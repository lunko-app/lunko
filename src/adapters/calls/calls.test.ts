import { describe, expect, it } from '@jest/globals'

import {
  type CallCaptionSegment,
  CloudVoiceConsentRequiredError,
  createNoopCallsAdapter,
  ListenerCannotUnmuteError,
  MLS_EXPORTER_SFRAME_LABEL,
  PublicRoomDisclosureRequiredError,
  type SFrameMlsKeyMaterial,
} from './index'

function makeSFrameKey(epoch: bigint, fill = 7): SFrameMlsKeyMaterial {
  return {
    baseKey: new Uint8Array(16).fill(fill),
    exporterLabel: MLS_EXPORTER_SFRAME_LABEL,
    mlsEpoch: epoch,
  }
}

describe('Seam (6) — Calls & voice rooms adapter port', () => {
  it('enforces RFC 9605 SFrame MLS key material for closed calls/rooms and public disclosure for open rooms', async () => {
    const calls = createNoopCallsAdapter()

    await expect(
      calls.join({
        callId: 'room-open-1',
        conversationId: 'conv-room-1',
        encryptionMode: 'public-webrtc',
        initialRole: 'listener',
        selfDisplayName: 'Halyna',
        selfInboxId: '11'.repeat(32),
        topology: 'sfu_room',
      }),
    ).rejects.toThrow(PublicRoomDisclosureRequiredError)

    const openSnapshot = await calls.join({
      callId: 'room-open-1',
      conversationId: 'conv-room-1',
      encryptionMode: 'public-webrtc',
      initialRole: 'listener',
      publicRoomAcknowledged: true,
      selfDisplayName: 'Halyna',
      selfInboxId: '11'.repeat(32),
      topology: 'sfu_room',
    })
    expect(openSnapshot.status).toBe('connected')
    expect(openSnapshot.selfMuted).toBe(true)

    // Listener cannot unmute until promoted, and can request the floor ("Ask to speak")
    await expect(calls.setMuted(false)).rejects.toThrow(ListenerCannotUnmuteError)
    const raised = await calls.askToSpeak()
    expect(raised.selfRaisedHand).toBe(true)
    await calls.leave()
  })

  it('manages host/speaker/listener roles, rotates SFrame MLS epoch key on eviction and gates cloud voice consent', async () => {
    const calls = createNoopCallsAdapter()
    const hostId = 'aa'.repeat(32)
    const guestId = 'bb'.repeat(32)

    await calls.join({
      callId: 'room-closed-1',
      conversationId: 'conv-closed-1',
      encryptionMode: 'sframe-mls',
      initialMlsKey: makeSFrameKey(1n),
      initialRole: 'host',
      selfDisplayName: 'Taras',
      selfInboxId: hostId,
      topology: 'sfu_room',
    })

    calls.simulatePeerJoined({
      displayName: 'Maksym',
      inboxId: guestId,
      muted: true,
      raisedHand: true,
      role: 'listener',
    })

    let snap = await calls.grantSpeaker(guestId)
    expect(snap.participants.find((p) => p.inboxId === guestId)?.role).toBe('speaker')

    snap = await calls.moveToListeners(guestId)
    expect(snap.participants.find((p) => p.inboxId === guestId)).toMatchObject({
      muted: true,
      role: 'listener',
    })

    // Removing a member from an sframe-mls room MUST advance the MLS epoch media key
    await expect(calls.removeParticipant(guestId, makeSFrameKey(1n))).rejects.toThrow(/strictly higher MLS epoch/)
    snap = await calls.removeParticipant(guestId, makeSFrameKey(2n, 9))
    expect(snap.currentMlsEpoch).toBe(2n)
    expect(snap.keyRotationCount).toBe(1)
    expect(snap.participants.map((p) => p.inboxId)).toEqual([hostId])

    // Live captions & voice translation (C-146)
    snap = await calls.setVoiceTranslation('on_device_captions')
    expect(snap.translationMode).toBe('on_device_captions')

    await expect(calls.setVoiceTranslation('cloud_consented_voice')).rejects.toThrow(CloudVoiceConsentRequiredError)
    snap = await calls.setVoiceTranslation('cloud_consented_voice', { leavesDeviceConsent: true })
    expect(snap.translationMode).toBe('cloud_consented_voice')

    const received: CallCaptionSegment[] = []
    const unsubscribe = calls.onCaption((segment) => received.push(segment))
    calls.simulateIncomingCaption({
      id: 'cap-1',
      isAiVoice: false,
      sourceLanguage: 'en',
      speakerInboxId: hostId,
      targetLanguage: 'uk',
      text: 'Привіт спільното Seeker',
      timestampMs: 1_797_000_010_000,
    })
    expect(received).toHaveLength(1)
    unsubscribe()
    calls.simulateIncomingCaption({
      id: 'cap-2',
      isAiVoice: false,
      sourceLanguage: 'en',
      speakerInboxId: hostId,
      targetLanguage: 'uk',
      text: 'Друга фраза',
      timestampMs: 1_797_000_012_000,
    })
    expect(received).toHaveLength(1)
  })
})
