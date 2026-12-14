import { useStore } from '@nanostores/react'
import { useRouter } from 'expo-router'
import { useMemo, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { EdgeBusyError, type ReportSent, sendReport } from '@/features/account/data-access/edge-account'
import { type ChatsCopy, CHATS_COPY } from '@/features/chats/chats-copy'
import { $contacts, blockPerson } from '@/features/chats/data-access/chat-directory'
import { useConversation } from '@/features/chats/data-access/use-conversation'
import { INBOX_ID } from '@/features/chats/util/invite'
import { messageLabel } from '@/features/chats/util/message-label'
import {
  buildReport,
  REPORT_MAX_MESSAGES,
  REPORT_REASONS,
  type ReportInput,
  type ReportReason,
  reportPreview,
} from '@/features/chats/util/report'
import { SAFETY_COPY, type SafetyCopy } from '@/features/safety/safety-copy'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Chip, Toggle } from '@/ui/controls'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton, Sheet } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

// A report about a person. The person picks the
// reason and marks the messages; before anything is sent, a sheet shows exactly what goes. Nothing
// from the chat leaves the phone unless it was marked here, and no AI reads it. A message with a link
// (a card, a payment request, a receipt, a wallet piece) is named as the chat names it, never shown as
// its raw link; the report still carries the message as it was received.

const NO_CONVERSATION = '0'.repeat(32)

type Sending =
  | { status: 'idle' }
  | { status: 'sending' }
  /** `again`: Edge already had this person's report from this phone today. */
  | { status: 'sent'; blocked: boolean; again: boolean }
  | { status: 'failed'; busy: boolean }

export function SafetyFeatureReport({ inboxId, block: blockFirst }: { inboxId: string; block: boolean }) {
  const copy = useCopy(SAFETY_COPY)
  const chats = useCopy(CHATS_COPY)
  const router = useRouter()
  const palette = usePalette()
  const contacts = useStore($contacts)
  const handle = contacts[inboxId]?.handle
  const name = handle ? `@${handle}` : copy.thisPerson
  const conversation = useConversation(inboxId)
  const { state } = conversation
  // Only messages the server has can be reported: one of mine still on its way has no id there.
  const texts = conversation.texts.filter((text) => !text.delivery)
  const [reason, setReason] = useState<ReportReason | null>(null)
  const [marked, setMarked] = useState<Set<string>>(() => new Set())
  const [alsoBlock, setAlsoBlock] = useState(blockFirst)
  const [reviewing, setReviewing] = useState(false)
  const [sending, setSending] = useState<Sending>({ status: 'idle' })

  // A chat with no message on this phone has no conversation to name: zeros stand for it.
  const conversationId = texts[0]?.conversationId ?? NO_CONVERSATION
  const input = useMemo<ReportInput | null>(
    () =>
      reason
        ? {
            conversationId,
            inboxId,
            messages: texts.filter((text) => marked.has(text.id)),
            reason,
          }
        : null,
    [conversationId, inboxId, marked, reason, texts],
  )

  if (!INBOX_ID.test(inboxId)) return null

  const toggle = (id: string) =>
    setMarked((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else if (next.size < REPORT_MAX_MESSAGES) next.add(id)
      return next
    })

  const send = async () => {
    if (!input) return
    setSending({ status: 'sending' })
    let sent: ReportSent
    try {
      sent = await sendReport(buildReport(input), inboxId)
    } catch (error) {
      console.warn('[report] not sent:', formatError(error))
      setSending({ busy: error instanceof EdgeBusyError, status: 'failed' })
      return
    }
    let blocked = false
    if (alsoBlock) {
      blocked = await blockPerson(inboxId).then(
        () => true,
        (error: unknown) => {
          console.warn('[report] block after report failed:', formatError(error))
          return false
        },
      )
    }
    setSending({ again: sent === 'already_reported', blocked, status: 'sent' })
  }

  const finish = () => {
    setReviewing(false)
    // A blocked person's chat is gone from the list: back to the list, not to their chat.
    if (sending.status === 'sent' && sending.blocked) router.dismissTo('/chats')
    else router.back()
  }

  return (
    <Screen
      header={
        <View style={styles.header}>
          <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
          <Txt accessibilityRole="header" numberOfLines={1} style={styles.title} variant="title2">
            {copy.reportTitle(name)}
          </Txt>
          <InfoButton body={copy.reportInfo} title={copy.reportInfoTitle} />
        </View>
      }
    >
      <Card style={styles.section}>
        <Txt variant="bodyStrong">{copy.reportWhy}</Txt>
        <View style={styles.reasons}>
          {REPORT_REASONS.map((id) => (
            <Chip key={id} label={copy.reasons[id]} onPress={() => setReason(id)} selected={reason === id} />
          ))}
        </View>
      </Card>

      <Card style={styles.section}>
        <View style={styles.sectionTop}>
          <Txt style={styles.flex} variant="bodyStrong">
            {copy.reportWhich}
          </Txt>
          <Txt tone="tertiary" variant="footnote">
            {copy.reportLimit(REPORT_MAX_MESSAGES)}
          </Txt>
        </View>
        <Txt tone="secondary" variant="subhead">
          {state.status === 'ready' && texts.length === 0 ? copy.reportNoMessages : copy.reportWhichHint}
        </Txt>
        <View style={styles.messages}>
          {texts.map((text) => {
            const on = marked.has(text.id)
            const label = messageLabel(text.text, chats)
            return (
              <Pressable
                accessibilityRole="checkbox"
                accessibilityState={{ checked: on }}
                key={text.id}
                onPress={() => toggle(text.id)}
                style={[styles.message, text.fromMe ? styles.mine : styles.theirs]}
              >
                <View
                  style={[
                    styles.bubble,
                    { backgroundColor: text.fromMe ? palette.bubbleOut : palette.bubbleIn },
                    on ? { borderColor: palette.accent, borderWidth: 2 } : null,
                  ]}
                >
                  {label ? (
                    <Txt color={palette.bubbleText} numberOfLines={2} variant="callout" weight={600}>
                      {label}
                    </Txt>
                  ) : (
                    <Txt color={palette.bubbleText} numberOfLines={6} variant="callout">
                      {text.text}
                    </Txt>
                  )}
                </View>
                <Icon
                  color={on ? palette.accent : palette.text3}
                  name={on ? 'check-circle' : 'plus-circle'}
                  size={22}
                />
              </Pressable>
            )
          })}
        </View>
      </Card>

      <Card style={styles.blockRow}>
        <Txt style={styles.flex} variant="bodyStrong">
          {copy.reportAlsoBlock(name)}
        </Txt>
        <Toggle accessibilityLabel={copy.reportAlsoBlock(name)} onChange={setAlsoBlock} value={alsoBlock} />
      </Card>

      <Button disabled={!reason} onPress={() => setReviewing(true)}>
        {copy.reportReview}
      </Button>

      <Sheet
        onClose={() => (sending.status === 'sent' ? finish() : setReviewing(false))}
        open={reviewing}
        title={sending.status === 'sent' ? copy.reportSent : copy.reportPreviewTitle}
      >
        {sending.status === 'sent' ? (
          <>
            <Txt tone="secondary">{sending.again ? copy.reportAlready : copy.reportSentBody}</Txt>
            {sending.blocked ? <Txt tone="secondary">{copy.reportSentAndBlocked}</Txt> : null}
            <Button onPress={finish}>{copy.done}</Button>
          </>
        ) : (
          <>
            <Txt tone="secondary">{copy.reportPreviewBody}</Txt>
            {input ? <ReportPreview chats={chats} copy={copy} input={input} /> : null}
            {sending.status === 'failed' ? (
              <Txt color={palette.mood.danger.text} variant="subhead">
                {sending.busy ? copy.reportBusy : copy.reportFailed}
              </Txt>
            ) : null}
            <Button kind="danger" loading={sending.status === 'sending'} onPress={() => void send()}>
              {copy.reportSend}
            </Button>
          </>
        )}
      </Sheet>
    </Screen>
  )
}

function ReportPreview({ chats, copy, input }: { chats: ChatsCopy; copy: SafetyCopy; input: ReportInput }) {
  const palette = usePalette()
  const lines = reportPreview(input)
  return (
    <View style={[styles.preview, { backgroundColor: palette.sunken }]}>
      <Txt tone="tertiary" variant="footnote">
        {copy.reportPreviewReason}
      </Txt>
      <Txt variant="bodyStrong">{copy.reasons[input.reason]}</Txt>
      {lines.length === 0 ? (
        <Txt tone="tertiary" variant="subhead">
          {copy.reportPreviewNone}
        </Txt>
      ) : (
        lines.map((line, index) => (
          <View key={index} style={styles.previewLine}>
            <Txt tone="tertiary" variant="footnote">
              {line.fromMe ? copy.reportFromMe : copy.reportFromThem}
            </Txt>
            <Txt numberOfLines={4} variant="subhead">
              {messageLabel(line.text, chats) ?? line.text}
            </Txt>
          </View>
        ))
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  blockRow: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  bubble: { borderColor: 'transparent', borderRadius: radius.md, borderWidth: 2, maxWidth: '80%', padding: space[3] },
  flex: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[1], marginLeft: -space[2], paddingTop: space[1] },
  message: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  messages: { gap: space[2] },
  mine: { flexDirection: 'row-reverse' },
  preview: { borderRadius: radius.md, gap: space[2], maxHeight: 320, padding: space[3] },
  previewLine: { gap: 2 },
  reasons: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  section: { gap: space[3] },
  sectionTop: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  theirs: {},
  title: { flex: 1 },
})
