import { useStore } from '@nanostores/react'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import {
  createNoopCallsAdapter,
  MLS_EXPORTER_SFRAME_LABEL,
  SFRAME_DEFAULT_KEY_BYTES,
  type CallSessionSnapshot,
} from '@/adapters/calls'
import { $account } from '@/features/account/data-access/account-store'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import {
  $publicSpaceAcknowledgments,
  acknowledgePublicSpace,
  type CommunitySpaceItem,
  localizedSpaceDescription,
} from '@/features/spaces/data-access/spaces-directory'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import { NothingLeavesInfoButton, SamplePill, SeekerPill, SpaceTopBar } from '@/features/spaces/ui/space-pills'
import { isSamplePeer, sampleRoomPeers } from '@/features/spaces/util/sample-room'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { OWN_NAME } from '@/i18n/languages'
import { Avatar, initials } from '@/ui/avatar'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { Sheet } from '@/ui/sheet'
import { Card, Screen, Well } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Closed and open voice rooms of the community preview. The calls adapter here connects to nobody: a
// room shows the person alone, and only a sample room shows made-up speakers, each with a "Sample"
// label, already in the room rather than joining it.

export function SpaceVoiceRoomView({ onBack, space: item }: { onBack: () => void; space: CommunitySpaceItem }) {
  const copy = useCopy(SPACES_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const account = useStore($account)
  const publicAcks = useStore($publicSpaceAcknowledgments)

  const isOpenRoom = item.metadata.access === 'public'
  const isSeekerOnly = item.metadata.access === 'seeker_sgt' || item.metadata.access === 'seeker_sgt_or_skr'
  const isHost = item.selfRole === 'superadmin' || item.selfRole === 'admin'

  const calls = useMemo(() => createNoopCallsAdapter(), [])
  const [snapshot, setSnapshot] = useState<CallSessionSnapshot>(() => calls.getSnapshot())
  const [liveCaption, setLiveCaption] = useState<string | null>(null)
  const [consentSheetOpen, setConsentSheetOpen] = useState(false)
  const [listenerHintShown, setListenerHintShown] = useState(false)

  const selfInboxId = '0'.repeat(63) + '1'
  const selfName =
    account.status === 'ready' ? account.profile.displayName?.trim() || `@${account.profile.handle}` : 'Me'

  const languageLabel = OWN_NAME[lang] ?? 'English'
  // The ready caption belongs to a sample room only; any other room shows captions that really arrive.
  const captionText = liveCaption ?? (item.isSample ? copy.voiceRoom.sampleCaption : null)
  const captionIsSample = liveCaption === null && Boolean(item.isSample)
  const samplePeers = useMemo(() => sampleRoomPeers(item), [item])

  useEffect(() => {
    let active = true
    const unsub = calls.onCaption((segment) => {
      if (active) setLiveCaption(segment.text)
    })

    async function connectRoom() {
      const initialRole = isHost ? 'host' : 'listener'
      await calls.join({
        callId: `room-${item.conversationId}`,
        conversationId: item.conversationId,
        encryptionMode: isOpenRoom ? 'public-webrtc' : 'sframe-mls',
        ...(isOpenRoom
          ? { publicRoomAcknowledged: true }
          : {
              initialMlsKey: {
                // A fresh random key for this session; no fixed key is ever used.
                baseKey: globalThis.crypto.getRandomValues(new Uint8Array(SFRAME_DEFAULT_KEY_BYTES)),
                exporterLabel: MLS_EXPORTER_SFRAME_LABEL,
                mlsEpoch: 1n,
              },
            }),
        initialRole,
        selfDisplayName: selfName,
        selfInboxId,
        topology: 'sfu_room',
      })
      // Only a sample room is seeded with its made-up speakers, before the room is shown.
      if (!isHost) {
        for (const peer of samplePeers) calls.simulatePeerJoined(peer)
      }
      const withCaptions = await calls.setVoiceTranslation('on_device_captions')
      if (active) setSnapshot(withCaptions)
    }

    if (!isOpenRoom || publicAcks[item.conversationId] || isHost) {
      void connectRoom()
    }

    return () => {
      active = false
      unsub()
      void calls.leave()
    }
  }, [calls, isHost, isOpenRoom, item.conversationId, publicAcks, samplePeers, selfInboxId, selfName])

  const needsPublicAck = isOpenRoom && !publicAcks[item.conversationId] && !isHost
  const speakers = snapshot.participants.filter((p) => p.role === 'host' || p.role === 'speaker')
  // A sample's listener count is made up and labelled; any other room counts who is really here.
  const listenerTotal =
    (item.isSample ? item.liveListenerCount : undefined) ?? Math.max(1, snapshot.participants.length)

  async function handleAskToSpeak() {
    const updated = await calls.askToSpeak()
    setSnapshot(updated)
  }

  async function handleToggleMic() {
    if (snapshot.selfRole === 'listener') {
      setListenerHintShown(true)
      return
    }
    const updated = await calls.setMuted(!snapshot.selfMuted)
    setSnapshot(updated)
  }

  async function handleApproveAiVoice() {
    const updated = await calls.setVoiceTranslation('cloud_consented_voice', {
      leavesDeviceConsent: true,
    })
    setSnapshot(updated)
    setConsentSheetOpen(false)
  }

  async function handleTurnOffAiVoice() {
    const updated = await calls.setVoiceTranslation('on_device_captions')
    setSnapshot(updated)
  }

  const subtitle = isOpenRoom
    ? `${copy.kinds.openRoom} · ${copy.list.listenersCount(listenerTotal)}`
    : `${copy.kinds.closedRoom} · ${copy.list.encryptedShort}`

  return (
    <View style={[styles.root, { backgroundColor: palette.canvas }]}>
      <SpaceTopBar
        backLabel={chatsCopy.back}
        onBack={onBack}
        subtitle={subtitle}
        title={item.metadata.title}
        trailing={
          <>
            {item.isSample ? <SamplePill /> : null}
            {isSeekerOnly ? <SeekerPill label={copy.voiceRoom.seekerOnlyPill} /> : null}
            <NothingLeavesInfoButton active={item.metadata.nothingLeaves} scopeId={item.conversationId} />
          </>
        }
      />

      <Screen scroll>
        {isOpenRoom ? (
          <View
            style={[
              styles.openRoomDisclosure,
              {
                backgroundColor: palette.mood.caution.tint,
                borderColor: alpha(palette.mood.caution.text, 0.3),
              },
            ]}
          >
            <Txt color={palette.mood.caution.text} variant="subhead" weight={700}>
              {copy.disclosures.openRoomPublic}
            </Txt>
            <Txt color={palette.mood.caution.text} variant="footnote" weight={600}>
              {copy.disclosures.recordingOff}
            </Txt>
          </View>
        ) : null}

        {needsPublicAck ? (
          <Card style={styles.ackCard}>
            <Txt variant="title3">{item.metadata.title}</Txt>
            {localizedSpaceDescription(item, lang) ? (
              <Txt tone="secondary" variant="body">
                {localizedSpaceDescription(item, lang)}
              </Txt>
            ) : null}
            <Button icon="microphone" onPress={() => acknowledgePublicSpace(item.conversationId)}>
              {copy.disclosures.acknowledgeAndJoinRoom}
            </Button>
          </Card>
        ) : (
          <>
            <Txt tone="secondary" variant="footnote" weight={600}>
              {copy.voiceRoom.speakersCount(speakers.length)}
            </Txt>

            <View style={styles.speakersGrid}>
              {speakers.map((speaker, idx) => {
                const activeSpeaking = !speaker.muted && idx === 0
                const roleLabel = speaker.role === 'host' ? copy.voiceRoom.roleHost : copy.voiceRoom.roleSpeaker
                return (
                  <View
                    key={speaker.inboxId}
                    style={[
                      styles.speakerTile,
                      {
                        backgroundColor: palette.surface,
                        borderColor: activeSpeaking ? palette.mood.calm.text : palette.border,
                        borderWidth: activeSpeaking ? 2 : 1,
                      },
                    ]}
                  >
                    <Avatar label={initials(speaker.displayName)} seed={speaker.inboxId} size={46} />
                    <Txt align="center" numberOfLines={1} variant="subhead" weight={700}>
                      {speaker.displayName}
                    </Txt>
                    <Txt
                      align="center"
                      color={activeSpeaking ? palette.mood.calm.text : palette.text3}
                      numberOfLines={1}
                      variant="caption"
                      weight={600}
                    >
                      {roleLabel}
                    </Txt>
                    {isSamplePeer(speaker) ? <SamplePill /> : null}
                  </View>
                )
              })}
            </View>

            <Txt tone="secondary" variant="footnote">
              {isSeekerOnly
                ? copy.voiceRoom.listeningSeekerCount(listenerTotal)
                : copy.voiceRoom.listeningCount(listenerTotal)}
            </Txt>

            <Pressable
              accessibilityRole="button"
              onPress={() =>
                snapshot.translationMode === 'cloud_consented_voice'
                  ? void handleTurnOffAiVoice()
                  : setConsentSheetOpen(true)
              }
              style={[
                styles.aiVoiceChip,
                {
                  backgroundColor:
                    snapshot.translationMode === 'cloud_consented_voice' ? palette.accentTint : palette.surface,
                  borderColor: snapshot.translationMode === 'cloud_consented_voice' ? palette.accent : palette.border,
                },
              ]}
            >
              <Icon color={palette.accentText} name="translate" size={16} />
              <Txt color={palette.accentText} style={styles.flex} variant="footnote" weight={600}>
                {snapshot.translationMode === 'cloud_consented_voice'
                  ? copy.voiceRoom.aiVoiceActive
                  : copy.voiceRoom.aiVoiceLabel}
              </Txt>
            </Pressable>

            {captionText ? (
              <Card style={styles.captionsCard}>
                <View style={styles.captionsHead}>
                  <Icon color={palette.text2} name="translate" size={15} />
                  <Txt style={styles.flex} tone="secondary" variant="caption" weight={600}>
                    {copy.voiceRoom.captionsOnDevice(languageLabel)}
                  </Txt>
                  {captionIsSample ? <SamplePill /> : null}
                </View>
                <Txt variant="subhead" weight={600}>
                  {captionText}
                </Txt>
              </Card>
            ) : null}

            {listenerHintShown && snapshot.selfRole === 'listener' ? (
              <Well>
                <Txt tone="secondary" variant="footnote">
                  {copy.voiceRoom.listenerMutedHint}
                </Txt>
              </Well>
            ) : null}
          </>
        )}
      </Screen>

      {!needsPublicAck ? (
        <View
          style={[
            styles.bottomBar,
            {
              backgroundColor: palette.surface,
              borderTopColor: palette.border,
              paddingBottom: Math.max(insets.bottom, space[3]),
            },
          ]}
        >
          <View style={styles.flex}>
            <Button
              disabled={snapshot.selfRole !== 'listener' || snapshot.selfRaisedHand}
              icon="hand-waving"
              kind={snapshot.selfRaisedHand ? 'primary' : 'secondary'}
              onPress={() => void handleAskToSpeak()}
            >
              {snapshot.selfRaisedHand ? copy.voiceRoom.handRaised : copy.voiceRoom.askToSpeak}
            </Button>
          </View>

          <IconButton
            accessibilityLabel={snapshot.selfMuted ? copy.voiceRoom.unmuteMic : copy.voiceRoom.muteMic}
            icon="microphone"
            onPress={() => void handleToggleMic()}
            tinted={!snapshot.selfMuted}
          />

          <IconButton
            accessibilityLabel={copy.voiceRoom.leaveRoom}
            color={palette.danger}
            icon="sign-out"
            onPress={() => {
              void calls.leave()
              onBack()
            }}
          />
        </View>
      ) : null}

      <Sheet
        onClose={() => setConsentSheetOpen(false)}
        open={consentSheetOpen}
        title={copy.voiceRoom.aiVoiceConsentTitle}
      >
        <View style={styles.consentBody}>
          <Txt tone="secondary" variant="body">
            {copy.voiceRoom.aiVoiceConsentBody}
          </Txt>
          <Button icon="translate" onPress={() => void handleApproveAiVoice()}>
            {copy.voiceRoom.aiVoiceConsentApprove}
          </Button>
          <Button kind="secondary" onPress={() => setConsentSheetOpen(false)}>
            {copy.voiceRoom.aiVoiceTurnOff}
          </Button>
        </View>
      </Sheet>
    </View>
  )
}

const styles = StyleSheet.create({
  ackCard: { gap: space[3] },
  aiVoiceChip: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    minHeight: 44,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  bottomBar: {
    alignItems: 'center',
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[3],
    paddingTop: space[3],
  },
  captionsCard: { gap: space[2] },
  captionsHead: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  consentBody: { gap: space[3] },
  flex: { flex: 1 },
  openRoomDisclosure: {
    borderRadius: radius.card,
    borderWidth: 1,
    gap: 4,
    padding: space[3],
  },
  root: { flex: 1 },
  speakerTile: {
    alignItems: 'center',
    borderRadius: radius.card,
    flexBasis: '30%',
    flexGrow: 1,
    gap: 6,
    minWidth: 96,
    padding: space[3],
  },
  speakersGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[2],
  },
})
