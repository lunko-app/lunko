// Calls & Voice Rooms Port (DECISIONS A-02, A-05, A-12, P-10, P-16 (3)/(5)/(6), C-141, C-146;
// T-227 Gate 2; CLAIMS.md §2):
// Abstracts signaling and audio/video transport behind one adapter:
// - 1:1 end-to-end encrypted calls over Cloudflare TURN relay (`p2p_turn_relay`),
// - Closed & open voice rooms over self-hosted LiveKit OSS SFU (`sfu_room`),
// - RFC 9605 (SFrame) §5.2 media frame encryption keyed from `MLS-Exporter("SFrame 1.0 Base Key", ...)`
//   for closed calls/rooms so the media server hears zero plaintext, vs `'public-webrtc'` for open
//   rooms (gated on explicit public-room acknowledgment, CLAIMS.md §2).

export const MLS_EXPORTER_SFRAME_LABEL = 'SFrame 1.0 Base Key' as const
export const SFRAME_DEFAULT_KEY_BYTES = 16

export type CallTopology = 'p2p_turn_relay' | 'sfu_room'

export type CallMediaEncryptionMode = 'sframe-mls' | 'public-webrtc'

export type CallParticipantRole = 'host' | 'speaker' | 'listener'

/**
 * Two-tier live captions & voice translation (`DECISIONS C-146`, `A-05`, `A-12`, `P-10`):
 * - `'off'`: disabled
 * - `'on_device_captions'`: offline subtitles on the listener's device
 * - `'private_hibiki_stream'`: streaming translation inside a private attested contour
 * - `'cloud_consented_voice'`: Whisper + Haiku + ElevenLabs Flash, allowed ONLY after explicit
 *   user consent marked «leaves your device» (`A-12`) and labelled as AI voice.
 */
export type VoiceTranslationMode = 'off' | 'on_device_captions' | 'private_hibiki_stream' | 'cloud_consented_voice'

export interface SFrameMlsKeyMaterial {
  readonly exporterLabel: typeof MLS_EXPORTER_SFRAME_LABEL
  readonly mlsEpoch: bigint
  readonly baseKey: Uint8Array
}

export interface CallParticipant {
  readonly inboxId: string
  readonly displayName: string
  readonly role: CallParticipantRole
  readonly muted: boolean
  readonly raisedHand: boolean
}

export interface CallCaptionSegment {
  readonly id: string
  readonly speakerInboxId: string
  readonly sourceLanguage: string
  readonly targetLanguage: string
  readonly text: string
  readonly isAiVoice: boolean
  readonly timestampMs: number
}

export interface JoinCallOptions {
  readonly callId: string
  readonly conversationId: string
  readonly topology: CallTopology
  readonly encryptionMode: CallMediaEncryptionMode
  readonly selfInboxId: string
  readonly selfDisplayName: string
  readonly initialRole: CallParticipantRole
  readonly videoEnabled?: boolean
  /** Required when `encryptionMode === 'sframe-mls'`. */
  readonly initialMlsKey?: SFrameMlsKeyMaterial
  /** Required (`true`) when `encryptionMode === 'public-webrtc'` (`CLAIMS.md` §2 open room line). */
  readonly publicRoomAcknowledged?: boolean
}

export interface CallSessionSnapshot {
  readonly callId: string
  readonly conversationId: string
  readonly status: 'idle' | 'connected' | 'ended'
  readonly topology: CallTopology
  readonly encryptionMode: CallMediaEncryptionMode
  readonly currentMlsEpoch: bigint | null
  readonly keyRotationCount: number
  readonly selfInboxId: string | null
  readonly selfRole: CallParticipantRole | null
  readonly selfMuted: boolean
  readonly selfRaisedHand: boolean
  readonly translationMode: VoiceTranslationMode
  readonly participants: readonly CallParticipant[]
}

export class PublicRoomDisclosureRequiredError extends Error {
  readonly code = 'PUBLIC_ROOM_DISCLOSURE_REQUIRED' as const

  constructor() {
    super('Joining an open room with public-webrtc requires explicit publicRoomAcknowledged consent (CLAIMS.md §2).')
    this.name = 'PublicRoomDisclosureRequiredError'
  }
}

export class SFrameKeyMaterialRequiredError extends Error {
  readonly code = 'SFRAME_MLS_KEY_REQUIRED' as const

  constructor() {
    super('Closed calls and rooms using sframe-mls require valid MLS-Exporter("SFrame 1.0 Base Key") material.')
    this.name = 'SFrameKeyMaterialRequiredError'
  }
}

export class ListenerCannotUnmuteError extends Error {
  readonly code = 'LISTENER_CANNOT_UNMUTE' as const

  constructor() {
    super('A room listener cannot unmute before the host grants speaker permission ("Ask to speak", P-16 (6)).')
    this.name = 'ListenerCannotUnmuteError'
  }
}

export class CloudVoiceConsentRequiredError extends Error {
  readonly code = 'CLOUD_VOICE_CONSENT_REQUIRED' as const

  constructor() {
    super('Cloud voice translation requires explicit "leaves your device" consent (DECISIONS A-12, C-146).')
    this.name = 'CloudVoiceConsentRequiredError'
  }
}

export function validateSFrameMlsKeyMaterial(material: SFrameMlsKeyMaterial | undefined): SFrameMlsKeyMaterial {
  if (
    !material ||
    material.exporterLabel !== MLS_EXPORTER_SFRAME_LABEL ||
    material.mlsEpoch < 0n ||
    material.baseKey.byteLength < SFRAME_DEFAULT_KEY_BYTES
  ) {
    throw new SFrameKeyMaterialRequiredError()
  }
  return material
}

export interface CallsPort {
  getSnapshot(): CallSessionSnapshot
  join(options: JoinCallOptions): Promise<CallSessionSnapshot>
  leave(): Promise<void>
  setMuted(muted: boolean): Promise<CallSessionSnapshot>
  /** Listener requests speaker permission («Попросити слово», `GLOSSARY.md`, `P-16 (6)`). */
  askToSpeak(): Promise<CallSessionSnapshot>
  /** Host grants speaker permission to a participant. */
  grantSpeaker(targetInboxId: string): Promise<CallSessionSnapshot>
  /** Host moves a speaker back to listeners and mutes them. */
  moveToListeners(targetInboxId: string): Promise<CallSessionSnapshot>
  /**
   * Host removes a participant from a room; in `'sframe-mls'` rooms this MUST rotate the MLS epoch
   * SFrame media key so the evicted participant hears zero subsequent frames (`T-227` Gate 2).
   */
  removeParticipant(targetInboxId: string, rotatedMlsKey?: SFrameMlsKeyMaterial): Promise<CallSessionSnapshot>
  /** Explicit MLS epoch key rotation hook invoked whenever the underlying MLS group advances epoch. */
  rotateEpochMediaKey(nextMlsKey: SFrameMlsKeyMaterial): Promise<CallSessionSnapshot>
  /** Configures live captions or synchronous voice translation (`C-146`). */
  setVoiceTranslation(
    mode: VoiceTranslationMode,
    options?: { readonly leavesDeviceConsent?: boolean },
  ): Promise<CallSessionSnapshot>
  /** Subscribes to live caption/translation segments; returns an unsubscribe callback. */
  onCaption(listener: (caption: CallCaptionSegment) => void): () => void
}
