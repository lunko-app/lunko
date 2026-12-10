import { useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useAccount } from '@/features/account/data-access/account-store'
import { EdgeBusyError, sendFeedback } from '@/features/account/data-access/edge-account'
import { useKeyboardOverlap } from '@/features/chats/data-access/use-keyboard-overlap'
import { readDeviceFacts } from '@/features/feedback/data-access/device-facts'
import { pickScreenshots } from '@/features/feedback/data-access/screenshots'
import { FEEDBACK_COPY } from '@/features/feedback/feedback-copy'
import {
  buildFeedback,
  factsLine,
  failureOf,
  FEEDBACK_KINDS,
  FEEDBACK_MAX_IMAGES,
  FEEDBACK_MAX_TEXT,
  type FeedbackFailure,
  type FeedbackInput,
  type FeedbackKind,
  feedbackProblem,
  feedbackSaid,
  type Screenshot,
} from '@/features/feedback/util/feedback'
import { formatError } from '@/features/wallet/util/format-error'
import { OWN_NAME, useCopy, useUiLanguage } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Chip, Toggle } from '@/ui/controls'
import { Icon, type IconName } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { InfoButton, Sheet } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt, textStyle } from '@/ui/text'

// Feedback to the LUNKO team (DECISIONS P-24, UX_FLOWS F-16): what does not work, what is awkward, or
// an idea, with up to three screenshots the person picks. Before anything goes, the sheet shows all of
// it; the @name goes only with the switch. Each block keeps at most one small line; the rest is under ⓘ.

const KIND_ICON: Record<FeedbackKind, IconName> = { awkward: 'question', broken: 'warning-circle', idea: 'sparkle' }

type Sending =
  { status: 'idle' } | { status: 'sending' } | { status: 'sent' } | { status: 'failed'; why: FeedbackFailure }

export function FeedbackFeature() {
  const copy = useCopy(FEEDBACK_COPY)
  const language = useUiLanguage()
  const router = useRouter()
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const account = useAccount()
  const handle = account.status === 'ready' ? account.profile.handle : null
  // Android 15+ draws edge to edge and no longer resizes for the keyboard: the button rides above it.
  const { onLayout: onKeyboardLayout, overlap: keyboardOverlap, ref: keyboardRef } = useKeyboardOverlap()
  const device = useMemo(() => readDeviceFacts(language), [language])
  const [kind, setKind] = useState<FeedbackKind | null>(null)
  const [text, setText] = useState('')
  const [shots, setShots] = useState<Screenshot[]>([])
  const [picking, setPicking] = useState(false)
  const [shotFailed, setShotFailed] = useState(false)
  const [reply, setReply] = useState(false)
  const [reviewing, setReviewing] = useState(false)
  const [sending, setSending] = useState<Sending>({ status: 'idle' })

  const input = useMemo<FeedbackInput | null>(
    () =>
      kind ? { device, images: shots.map((shot) => shot.base64), kind, reply: reply && handle !== null, text } : null,
    [device, handle, kind, reply, shots, text],
  )
  const ready = input !== null && feedbackProblem(input) === null
  const prompt = kind ? copy.prompts[kind] : copy.promptAny

  const addShots = async () => {
    setPicking(true)
    setShotFailed(false)
    try {
      const picked = await pickScreenshots(FEEDBACK_MAX_IMAGES - shots.length)
      setShots((current) => [...current, ...picked.shots].slice(0, FEEDBACK_MAX_IMAGES))
      if (picked.failed > 0) setShotFailed(true)
    } catch (error) {
      console.warn('[feedback] screenshot not added:', formatError(error))
      setShotFailed(true)
    } finally {
      setPicking(false)
    }
  }

  const send = async () => {
    if (!input || !ready) return
    setSending({ status: 'sending' })
    try {
      await sendFeedback(buildFeedback(input))
    } catch (error) {
      console.warn('[feedback] not sent:', formatError(error))
      setSending({ status: 'failed', why: failureOf(error instanceof EdgeBusyError ? error.code : null) })
      return
    }
    setSending({ status: 'sent' })
  }

  const finish = () => {
    setReviewing(false)
    router.back()
  }

  const failure =
    sending.status === 'failed'
      ? { busy: copy.busy, failed: copy.failed, unavailable: copy.unavailable }[sending.why]
      : null

  return (
    <Screen
      contentStyle={styles.screen}
      header={
        <View style={styles.header}>
          <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
          <Txt accessibilityRole="header" numberOfLines={1} style={styles.title} variant="title2">
            {copy.title}
          </Txt>
          <InfoButton body={copy.info} title={copy.infoTitle} />
        </View>
      }
      scroll={false}
    >
      <View
        onLayout={onKeyboardLayout}
        ref={keyboardRef}
        style={[styles.fill, { paddingBottom: Math.max(insets.bottom, keyboardOverlap) }]}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          style={styles.fill}
        >
          <Card style={styles.card}>
            <Txt variant="bodyStrong">{copy.kindLabel}</Txt>
            <View style={styles.chips}>
              {FEEDBACK_KINDS.map((id) => (
                <Chip
                  icon={KIND_ICON[id]}
                  key={id}
                  label={copy.kinds[id]}
                  onPress={() => setKind(id)}
                  selected={kind === id}
                />
              ))}
            </View>
          </Card>

          <Card style={styles.card}>
            <TextInput
              accessibilityLabel={prompt}
              maxLength={FEEDBACK_MAX_TEXT}
              multiline
              onChangeText={setText}
              placeholder={prompt}
              placeholderTextColor={palette.text3}
              selectionColor={palette.accent}
              style={[
                styles.field,
                textStyle('body', 500),
                { backgroundColor: palette.sunken, borderColor: palette.border, color: palette.text },
              ]}
              textAlignVertical="top"
              value={text}
            />
          </Card>

          <Card style={styles.card}>
            <View style={styles.cardTop}>
              <Txt style={styles.flex} variant="bodyStrong">
                {copy.shots}
              </Txt>
              <Txt tone="tertiary" variant="footnote">
                {copy.shotsCount(shots.length, FEEDBACK_MAX_IMAGES)}
              </Txt>
            </View>
            <View style={styles.shots}>
              {shots.map((shot, index) => (
                <View key={shot.uri} style={[styles.tile, { borderColor: palette.border }]}>
                  <Image resizeMode="cover" source={{ uri: shot.uri }} style={styles.tileImage} />
                  <Pressable
                    accessibilityLabel={copy.removeShot}
                    accessibilityRole="button"
                    hitSlop={8}
                    onPress={() => setShots((current) => current.filter((_, at) => at !== index))}
                    style={[styles.remove, { backgroundColor: alpha(palette.brand.ink, 0.72) }]}
                  >
                    <Icon color={palette.brand.surface} name="x" size={13} />
                  </Pressable>
                </View>
              ))}
              {shots.length < FEEDBACK_MAX_IMAGES ? (
                <Pressable
                  accessibilityLabel={copy.addShot}
                  accessibilityRole="button"
                  disabled={picking}
                  onPress={() => void addShots()}
                  style={({ pressed }) => [
                    styles.tile,
                    styles.add,
                    { backgroundColor: palette.accentTint, borderColor: alpha(palette.accentFill, 0.55) },
                    pressed ? { opacity: 0.8 } : null,
                  ]}
                >
                  {picking ? (
                    <ActivityIndicator color={palette.accentText} />
                  ) : (
                    <>
                      <Icon color={palette.accentText} name="image" size={26} />
                      <Txt color={palette.accentText} variant="footnote" weight={700}>
                        {copy.addShot}
                      </Txt>
                    </>
                  )}
                </Pressable>
              ) : null}
            </View>
            {shotFailed ? (
              <Txt color={palette.mood.danger.text} variant="subhead">
                {copy.shotFailed}
              </Txt>
            ) : null}
          </Card>
        </ScrollView>
        <View style={styles.footer}>
          <Button disabled={!ready} onPress={() => setReviewing(true)}>
            {copy.review}
          </Button>
        </View>
      </View>

      <Sheet
        onClose={() => (sending.status === 'sent' ? finish() : setReviewing(false))}
        open={reviewing}
        title={sending.status === 'sent' ? copy.sent : copy.previewTitle}
      >
        {sending.status === 'sent' ? (
          <>
            <Txt tone="secondary">{copy.sentBody}</Txt>
            <Button onPress={finish}>{copy.done}</Button>
          </>
        ) : input ? (
          <>
            <View style={[styles.preview, { backgroundColor: palette.sunken }]}>
              <View style={styles.kindTag}>
                <Chip label={copy.kinds[input.kind]} selected />
              </View>
              <Txt variant="subhead">{feedbackSaid(input.text).trim()}</Txt>
              {shots.length > 0 ? (
                <View style={styles.minis}>
                  {shots.map((shot) => (
                    <Image
                      key={shot.uri}
                      resizeMode="cover"
                      source={{ uri: shot.uri }}
                      style={[styles.mini, { borderColor: palette.border }]}
                    />
                  ))}
                </View>
              ) : null}
              <Txt style={[styles.facts, { borderColor: palette.border }]} tone="tertiary" variant="footnote">
                {factsLine(device, OWN_NAME[language])}
              </Txt>
            </View>
            {handle ? (
              <View style={styles.replyRow}>
                <Txt style={styles.flex} variant="bodyStrong">
                  {copy.reply(handle)}
                </Txt>
                <Toggle accessibilityLabel={copy.reply(handle)} onChange={setReply} value={reply} />
              </View>
            ) : null}
            {failure ? (
              <Txt color={palette.mood.danger.text} variant="subhead">
                {failure}
              </Txt>
            ) : null}
            <Button icon="paper-plane-tilt" loading={sending.status === 'sending'} onPress={() => void send()}>
              {copy.send}
            </Button>
          </>
        ) : null}
      </Sheet>
    </Screen>
  )
}

const TILE_WIDTH = 84
const TILE_HEIGHT = 150

const styles = StyleSheet.create({
  add: { alignItems: 'center', borderStyle: 'dashed', borderWidth: 1.5, gap: space[1], justifyContent: 'center' },
  card: { gap: space[3] },
  cardTop: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  facts: { borderTopWidth: StyleSheet.hairlineWidth, paddingTop: space[2] },
  field: {
    borderRadius: radius.md,
    borderWidth: 1,
    minHeight: 120,
    paddingHorizontal: space[3],
    paddingVertical: space[3],
  },
  fill: { flex: 1 },
  flex: { flex: 1 },
  footer: { paddingTop: space[3] },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[1], marginLeft: -space[2], paddingTop: space[1] },
  kindTag: { alignItems: 'flex-start' },
  mini: { borderRadius: radius.xs, borderWidth: StyleSheet.hairlineWidth, height: 78, width: 44 },
  minis: { flexDirection: 'row', gap: space[2] },
  preview: { borderRadius: radius.md, gap: space[3], padding: space[3] },
  remove: {
    alignItems: 'center',
    borderRadius: 12,
    height: 24,
    justifyContent: 'center',
    position: 'absolute',
    right: 5,
    top: 5,
    width: 24,
  },
  replyRow: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  screen: { paddingBottom: space[3] },
  scroll: { gap: space[4], paddingBottom: space[4] },
  shots: { flexDirection: 'row', gap: space[3] },
  tile: {
    borderRadius: radius.sm,
    borderWidth: StyleSheet.hairlineWidth,
    height: TILE_HEIGHT,
    overflow: 'hidden',
    width: TILE_WIDTH,
  },
  tileImage: { height: '100%', width: '100%' },
  title: { flex: 1 },
})
