import {
  type CallCaptionSegment,
  type CallParticipant,
  type CallSessionSnapshot,
  type CallsPort,
  CloudVoiceConsentRequiredError,
  type JoinCallOptions,
  ListenerCannotUnmuteError,
  PublicRoomDisclosureRequiredError,
  type SFrameMlsKeyMaterial,
  validateSFrameMlsKeyMaterial,
  type VoiceTranslationMode,
} from './port'

// Deterministic in-memory / no-network implementation of CallsPort before R3/R5 WebRTC native transport
// is linked (`MOBILE_ARCHITECTURE.md` line 46). Enforces all privacy, SFrame MLS key rotation, role
// and explicit cloud-consent invariants so call/room flows can be built and unit-tested cleanly.

function idleSnapshot(): CallSessionSnapshot {
  return Object.freeze({
    callId: '',
    conversationId: '',
    currentMlsEpoch: null,
    encryptionMode: 'sframe-mls',
    keyRotationCount: 0,
    participants: Object.freeze([]),
    selfInboxId: null,
    selfMuted: true,
    selfRaisedHand: false,
    selfRole: null,
    status: 'idle',
    topology: 'p2p_turn_relay',
    translationMode: 'off',
  })
}

export interface NoopCallsAdapter extends CallsPort {
  /** Test/simulation helper: adds a remote participant to the active call or room. */
  simulatePeerJoined(peer: CallParticipant): CallSessionSnapshot
  /** Test/simulation helper: emits a live caption segment to registered listeners. */
  simulateIncomingCaption(caption: CallCaptionSegment): void
}

export function createNoopCallsAdapter(): NoopCallsAdapter {
  let state: CallSessionSnapshot = idleSnapshot()
  const captionListeners = new Set<(caption: CallCaptionSegment) => void>()

  function requireConnected(): CallSessionSnapshot {
    if (state.status !== 'connected' || !state.selfInboxId) {
      throw new Error('No active call or voice room session.')
    }
    return state
  }

  function requireHost(): CallSessionSnapshot {
    const active = requireConnected()
    if (active.selfRole !== 'host') {
      throw new Error('Only the room host can manage speakers or remove participants.')
    }
    return active
  }

  function updateParticipant(
    inboxId: string,
    updater: (current: CallParticipant) => CallParticipant,
  ): CallParticipant[] {
    return state.participants.map((item) => (item.inboxId === inboxId ? Object.freeze(updater(item)) : item))
  }

  return {
    getSnapshot: () => state,

    async join(options: JoinCallOptions): Promise<CallSessionSnapshot> {
      if (options.topology === 'p2p_turn_relay' && options.encryptionMode !== 'sframe-mls') {
        throw new Error('1:1 calls must always be end-to-end encrypted with sframe-mls (P-16 (3)).')
      }
      if (options.encryptionMode === 'public-webrtc') {
        if (options.publicRoomAcknowledged !== true) {
          throw new PublicRoomDisclosureRequiredError()
        }
      }

      let epoch: bigint | null = null
      if (options.encryptionMode === 'sframe-mls') {
        const key = validateSFrameMlsKeyMaterial(options.initialMlsKey)
        epoch = key.mlsEpoch
      }

      const initialMuted = options.initialRole === 'listener'
      const selfParticipant: CallParticipant = Object.freeze({
        displayName: options.selfDisplayName,
        inboxId: options.selfInboxId,
        muted: initialMuted,
        raisedHand: false,
        role: options.initialRole,
      })

      state = Object.freeze({
        callId: options.callId,
        conversationId: options.conversationId,
        currentMlsEpoch: epoch,
        encryptionMode: options.encryptionMode,
        keyRotationCount: 0,
        participants: Object.freeze([selfParticipant]),
        selfInboxId: options.selfInboxId,
        selfMuted: initialMuted,
        selfRaisedHand: false,
        selfRole: options.initialRole,
        status: 'connected',
        topology: options.topology,
        translationMode: 'off',
      })
      return state
    },

    async leave(): Promise<void> {
      if (state.status === 'idle') return
      state = Object.freeze({
        ...idleSnapshot(),
        callId: state.callId,
        conversationId: state.conversationId,
        status: 'ended',
      })
    },

    async setMuted(muted: boolean): Promise<CallSessionSnapshot> {
      const active = requireConnected()
      if (!muted && active.selfRole === 'listener') {
        throw new ListenerCannotUnmuteError()
      }
      const nextParticipants = updateParticipant(active.selfInboxId!, (self) => ({ ...self, muted }))
      state = Object.freeze({
        ...active,
        participants: Object.freeze(nextParticipants),
        selfMuted: muted,
      })
      return state
    },

    async askToSpeak(): Promise<CallSessionSnapshot> {
      const active = requireConnected()
      if (active.selfRole !== 'listener') {
        return active
      }
      const nextParticipants = updateParticipant(active.selfInboxId!, (self) => ({ ...self, raisedHand: true }))
      state = Object.freeze({
        ...active,
        participants: Object.freeze(nextParticipants),
        selfRaisedHand: true,
      })
      return state
    },

    async grantSpeaker(targetInboxId: string): Promise<CallSessionSnapshot> {
      const active = requireHost()
      const nextParticipants = updateParticipant(targetInboxId, (member) => ({
        ...member,
        raisedHand: false,
        role: member.role === 'host' ? 'host' : 'speaker',
      }))
      const isSelf = targetInboxId === active.selfInboxId
      state = Object.freeze({
        ...active,
        participants: Object.freeze(nextParticipants),
        ...(isSelf ? { selfRaisedHand: false, selfRole: 'host' as const } : {}),
      })
      return state
    },

    async moveToListeners(targetInboxId: string): Promise<CallSessionSnapshot> {
      const active = requireHost()
      if (targetInboxId === active.selfInboxId) {
        throw new Error('The room host cannot demote themselves to listener.')
      }
      const nextParticipants = updateParticipant(targetInboxId, (member) => ({
        ...member,
        muted: true,
        raisedHand: false,
        role: 'listener',
      }))
      state = Object.freeze({
        ...active,
        participants: Object.freeze(nextParticipants),
      })
      return state
    },

    async removeParticipant(targetInboxId: string, rotatedMlsKey?: SFrameMlsKeyMaterial): Promise<CallSessionSnapshot> {
      const active = requireHost()
      if (targetInboxId === active.selfInboxId) {
        throw new Error('Host cannot remove themselves; end or leave the room instead.')
      }
      const remaining = active.participants.filter((member) => member.inboxId !== targetInboxId)
      if (remaining.length === active.participants.length) {
        return active
      }

      let nextEpoch = active.currentMlsEpoch
      let nextRotations = active.keyRotationCount
      if (active.encryptionMode === 'sframe-mls') {
        const verified = validateSFrameMlsKeyMaterial(rotatedMlsKey)
        if (active.currentMlsEpoch !== null && verified.mlsEpoch <= active.currentMlsEpoch) {
          throw new Error('Removing a participant from an sframe-mls room requires a strictly higher MLS epoch key.')
        }
        nextEpoch = verified.mlsEpoch
        nextRotations += 1
      }

      state = Object.freeze({
        ...active,
        currentMlsEpoch: nextEpoch,
        keyRotationCount: nextRotations,
        participants: Object.freeze(remaining),
      })
      return state
    },

    async rotateEpochMediaKey(nextMlsKey: SFrameMlsKeyMaterial): Promise<CallSessionSnapshot> {
      const active = requireConnected()
      if (active.encryptionMode !== 'sframe-mls') {
        throw new Error('rotateEpochMediaKey applies only to sframe-mls encrypted calls and rooms.')
      }
      const verified = validateSFrameMlsKeyMaterial(nextMlsKey)
      if (active.currentMlsEpoch !== null && verified.mlsEpoch <= active.currentMlsEpoch) {
        throw new Error('Next MLS epoch must be strictly greater than currentMlsEpoch.')
      }
      state = Object.freeze({
        ...active,
        currentMlsEpoch: verified.mlsEpoch,
        keyRotationCount: active.keyRotationCount + 1,
      })
      return state
    },

    async setVoiceTranslation(
      mode: VoiceTranslationMode,
      options: { readonly leavesDeviceConsent?: boolean } = {},
    ): Promise<CallSessionSnapshot> {
      const active = requireConnected()
      if (mode === 'cloud_consented_voice' && options.leavesDeviceConsent !== true) {
        throw new CloudVoiceConsentRequiredError()
      }
      state = Object.freeze({
        ...active,
        translationMode: mode,
      })
      return state
    },

    onCaption(listener: (caption: CallCaptionSegment) => void): () => void {
      captionListeners.add(listener)
      return () => {
        captionListeners.delete(listener)
      }
    },

    simulatePeerJoined(peer: CallParticipant): CallSessionSnapshot {
      const active = requireConnected()
      const filtered = active.participants.filter((item) => item.inboxId !== peer.inboxId)
      state = Object.freeze({
        ...active,
        participants: Object.freeze([...filtered, Object.freeze({ ...peer })]),
      })
      return state
    },

    simulateIncomingCaption(caption: CallCaptionSegment): void {
      requireConnected()
      const frozen = Object.freeze({ ...caption })
      for (const listener of captionListeners) {
        listener(frozen)
      }
    },
  }
}
