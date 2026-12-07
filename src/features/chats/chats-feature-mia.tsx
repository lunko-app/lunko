import { useRouter } from 'expo-router'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, type ScrollViewInstance, StyleSheet, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import type { MessagingText } from '@/adapters/messaging/xmtp'
import { MIA_INBOX } from '@/core/config'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { $cardForMia } from '@/features/chats/data-access/card-for-mia'
import { useConversation } from '@/features/chats/data-access/use-conversation'
import { useKeyboardOverlap } from '@/features/chats/data-access/use-keyboard-overlap'
import { BotPill } from '@/features/chats/ui/chat-ui-bot-pill'
import { ChatUiLivingCard } from '@/features/chats/ui/chat-ui-living-card'
import { ChatUiPaymentRequest } from '@/features/chats/ui/chat-ui-payment-request'
import { ChatUiReceipt } from '@/features/chats/ui/chat-ui-receipt'
import { ChatUiTextBubble } from '@/features/chats/ui/chat-ui-text-bubble'
import { assetLink, paidLink, parseChatLink } from '@/features/chats/util/chat-links'
import { setFeature, useFeatures } from '@/features/my-lunko/data-access/features-store'
import { PayUiReceipt } from '@/features/pay/ui/pay-ui-receipt'
import { PayUiVerifiedRequest } from '@/features/pay/ui/pay-ui-verified-request'
import type { PayRequest } from '@/features/pay/util/pay-request'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy } from '@/i18n/language'
import { Avatar } from '@/ui/avatar'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { Sheet } from '@/ui/sheet'
import { Card, VeilLight } from '@/ui/surface'
import { Txt } from '@/ui/text'

export function ChatsFeatureMia() {
  const copy = useCopy(CHATS_COPY)
  if (!MIA_INBOX) {
    return (
      <ChatFrame>
        <Card style={styles.notice}>
          <Txt variant="bodyStrong">{copy.unavailableTitle}</Txt>
          <Txt tone="secondary" variant="body">
            {copy.unavailableBody}
          </Txt>
        </Card>
      </ChatFrame>
    )
  }
  return <MiaChat peer={MIA_INBOX} />
}

interface SentReceipt {
  at: number
  signature: string
  /** Set when the receipt answers a Verified Request. */
  requestId?: string
}

function ChatFrame({ children, onClear }: { children: ReactNode; onClear?: () => void }) {
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  return (
    <View style={[styles.frame, { backgroundColor: palette.canvas, paddingTop: insets.top }]}>
      <VeilLight corner="left" />
      <MiaHeader onClear={onClear} />
      {children}
    </View>
  )
}

/** How long after a new message the chat keeps following the end while its card loads. */
const FOLLOW_NEW_MESSAGE_MS = 4000

function MiaChat({ peer }: { peer: string }) {
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const { clear, retry, send, state, texts } = useConversation(peer)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [askClear, setAskClear] = useState(false)
  /** A card from the Lens that did not go out; "Try again" sends it again. */
  const [unsentCard, setUnsentCard] = useState<string | null>(null)
  const scroll = useRef<ScrollViewInstance>(null)
  const { onLayout: onKeyboardLayout, overlap: keyboardOverlap, ref: keyboardRef } = useKeyboardOverlap()

  // Keep the latest message in view when the keyboard opens or closes.
  useEffect(() => {
    scroll.current?.scrollToEnd({ animated: true })
  }, [keyboardOverlap])

  // A new message scrolls the chat to the end, and so does a card of it that finishes loading
  // right after. A card the person opens later ("Details") stays where it is.
  const followUntil = useRef(0)
  useEffect(() => {
    followUntil.current = Date.now() + FOLLOW_NEW_MESSAGE_MS
  }, [texts.length])

  // A card the person chose in the Lens goes out once, as soon as the chat is open (UX_FLOWS F-06).
  // The message carries only the asset's address (A-10).
  useEffect(() => {
    if (state.status !== 'ready') return
    return $cardForMia.subscribe((mint) => {
      if (!mint) return
      $cardForMia.set(null)
      setUnsentCard(null)
      setSending(true)
      setSendError(null)
      send(assetLink(mint))
        .catch((error: unknown) => {
          setSendError(formatError(error))
          setUnsentCard(mint)
        })
        .finally(() => setSending(false))
    })
  }, [send, state.status])

  // The technical reason of a failure goes to the device log only (B-09).
  useEffect(() => {
    if (sendError) console.warn('Message not sent:', sendError)
  }, [sendError])
  useEffect(() => {
    if (state.status === 'failed') console.warn('Chat did not open:', state.error)
  }, [state])

  const receipts: SentReceipt[] = texts.flatMap((text) => {
    const link = text.fromMe ? parseChatLink(text.text) : null
    return link?.kind === 'paid'
      ? [{ at: text.sentAt.getTime(), requestId: link.requestId, signature: link.signature }]
      : []
  })

  async function submit(value: string) {
    const text = value.trim()
    if (!text || sending) return
    setSending(true)
    setSendError(null)
    try {
      await send(text)
      setDraft('')
    } catch (error) {
      setSendError(formatError(error))
    } finally {
      setSending(false)
    }
  }

  const canSend = state.status === 'ready' && !sending && draft.trim().length > 0

  return (
    <View
      onLayout={onKeyboardLayout}
      ref={keyboardRef}
      style={[styles.frame, { backgroundColor: palette.canvas, paddingTop: insets.top }]}
    >
      <VeilLight corner="left" />
      <MiaHeader onClear={texts.length > 0 ? () => setAskClear(true) : undefined} />
      <ScrollView
        contentContainerStyle={styles.messages}
        keyboardShouldPersistTaps="handled"
        onContentSizeChange={() => {
          if (Date.now() < followUntil.current) scroll.current?.scrollToEnd({ animated: true })
        }}
        ref={scroll}
        style={styles.flex}
      >
        {state.status === 'connecting' ? (
          <Txt align="center" tone="tertiary" variant="footnote">
            {copy.opening}
          </Txt>
        ) : null}
        {state.status === 'failed' ? (
          <Card style={styles.notice}>
            <Txt variant="bodyStrong">{copy.notOpened}</Txt>
            <Txt tone="secondary" variant="body">
              {copy.checkConnection}
            </Txt>
            <Button icon="arrow-clockwise" kind="secondary" onPress={retry} size="small">
              {copy.tryAgain}
            </Button>
          </Card>
        ) : null}
        {state.status === 'ready' && texts.length === 0 ? (
          <View style={styles.empty}>
            <Txt align="center" tone="secondary" variant="body">
              {copy.miaHint}
            </Txt>
            <Button disabled={sending} onPress={() => void submit('👋')}>
              {copy.sayHi}
            </Button>
          </View>
        ) : null}
        {texts.map((text) => (
          <ChatMessage
            key={text.id}
            onPaid={(signature) => send(paidLink(signature))}
            onPaidRequest={(signature, request) => send(paidLink(signature, request.cluster, request.requestId))}
            receipts={receipts}
            text={text}
          />
        ))}
      </ScrollView>

      {sendError ? (
        <View style={styles.sendError}>
          <Icon color={palette.mood.caution.text} filled name="warning-circle" size={18} />
          <Txt color={palette.mood.caution.text} style={styles.flex} variant="subhead">
            {`${copy.notSent}. ${copy.checkConnection}`}
          </Txt>
          {unsentCard ? (
            <Button kind="ghost" onPress={() => $cardForMia.set(unsentCard)} size="small">
              {copy.tryAgain}
            </Button>
          ) : null}
        </View>
      ) : null}
      <View
        style={[
          styles.composer,
          { paddingBottom: keyboardOverlap > 0 ? keyboardOverlap + space[2] : Math.max(insets.bottom, space[2]) },
        ]}
      >
        <View style={[styles.field, { backgroundColor: palette.surface, borderColor: palette.border }]}>
          <TextInput
            accessibilityLabel={copy.message}
            editable={state.status === 'ready' && !sending}
            multiline
            onChangeText={setDraft}
            placeholder={copy.message}
            placeholderTextColor={palette.text3}
            selectionColor={palette.accent}
            style={[styles.input, { color: palette.text }]}
            value={draft}
          />
        </View>
        <Pressable
          accessibilityLabel={copy.send}
          accessibilityRole="button"
          accessibilityState={{ disabled: !canSend }}
          disabled={!canSend}
          onPress={() => void submit(draft)}
          style={({ pressed }) => [
            styles.send,
            {
              backgroundColor: canSend ? palette.send : palette.sunken,
              boxShadow: canSend ? `0px 6px 16px -6px ${alpha(palette.send, 0.7)}` : undefined,
              transform: [{ scale: pressed ? 0.94 : 1 }],
            },
          ]}
        >
          <Icon color={canSend ? palette.onSend : palette.text3} filled name="paper-plane-tilt" size={22} />
        </Pressable>
      </View>

      <Sheet onClose={() => setAskClear(false)} open={askClear} title={copy.clearTitle}>
        <Txt tone="secondary" variant="body">
          {copy.clearBody}
        </Txt>
        <Button
          icon="broom"
          kind="danger"
          onPress={() => {
            setAskClear(false)
            void clear()
          }}
        >
          {copy.clear}
        </Button>
        <Button kind="ghost" onPress={() => setAskClear(false)}>
          {copy.cancel}
        </Button>
      </Sheet>
    </View>
  )
}

function ChatMessage({
  onPaid,
  onPaidRequest,
  receipts,
  text,
}: {
  onPaid: (signature: string) => Promise<void>
  onPaidRequest: (signature: string, request: PayRequest) => Promise<void>
  receipts: SentReceipt[]
  text: MessagingText
}) {
  const features = useFeatures()
  const link = parseChatLink(text.text)
  // A card or a transfer of a feature switched off in My LUNKO is not lost: one line says how to
  // see it (P-14 (5)).
  if (link?.kind === 'asset') {
    return features.lens ? <ChatUiLivingCard mint={link.mint} /> : <TurnOnLine feature="lens" />
  }
  const money = link?.kind === 'verified-request' || link?.kind === 'request' || link?.kind === 'paid'
  if (money && !features.money) return <TurnOnLine feature="money" />
  if (link?.kind === 'verified-request' && !text.fromMe) {
    const paid = receipts.find((receipt) => receipt.requestId === link.request.requestId)
    return (
      <PayUiVerifiedRequest fromBot onPaid={onPaidRequest} paidSignature={paid?.signature} request={link.request} />
    )
  }
  if (link?.kind === 'request' && !text.fromMe) {
    const paid = receipts.find((receipt) => !receipt.requestId && receipt.at >= text.sentAt.getTime())
    return (
      <ChatUiPaymentRequest
        amountSol={link.amountSol}
        fromName="Mia"
        lamports={link.lamports}
        onPaid={onPaid}
        paidSignature={paid?.signature}
        recipient={link.recipient}
      />
    )
  }
  if (link?.kind === 'paid' && link.requestId) {
    return <PayUiReceipt cluster={link.cluster} fromMe={text.fromMe} peerName="Mia" signature={link.signature} />
  }
  if (link?.kind === 'paid') return <ChatUiReceipt fromMe={text.fromMe} peerName="Mia" signature={link.signature} />
  return <ChatUiTextBubble text={text} />
}

function TurnOnLine({ feature }: { feature: 'lens' | 'money' }) {
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  return (
    <View style={[styles.turnOn, { backgroundColor: palette.sunken }]}>
      <Icon color={palette.text2} name={feature === 'money' ? 'wallet' : 'scan'} size={18} />
      <Txt style={styles.flex} tone="secondary" variant="subhead">
        {copy.turnOn(copy.features[feature])}
      </Txt>
      <Button kind="ghost" onPress={() => setFeature(feature, true)} size="small">
        {copy.enable}
      </Button>
    </View>
  )
}

export function MiaAvatar({ size = 40 }: { size?: number }) {
  return <Avatar accent="iris" label="M" ring seed="mia" size={size} />
}

function MiaHeader({ onClear }: { onClear?: () => void }) {
  const copy = useCopy(CHATS_COPY)
  const router = useRouter()
  return (
    <View style={styles.header}>
      <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
      <MiaAvatar size={40} />
      <View style={styles.headerText}>
        <View style={styles.nameRow}>
          <Txt numberOfLines={1} variant="bodyStrong">
            Mia
          </Txt>
          <BotPill />
        </View>
        <Txt numberOfLines={1} tone="secondary" variant="footnote">
          {copy.botServerLine}
        </Txt>
      </View>
      {onClear ? <IconButton accessibilityLabel={copy.clear} icon="broom" onPress={onClear} /> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  composer: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[3],
    paddingTop: space[2],
  },
  empty: { alignItems: 'center', gap: space[4], paddingHorizontal: space[6], paddingVertical: space[12] },
  field: {
    borderRadius: radius.bubble + 4,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: space[4],
  },
  flex: { flex: 1 },
  frame: { flex: 1 },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[2],
    paddingVertical: space[1],
  },
  headerText: { flex: 1, gap: 2, marginLeft: space[1] },
  input: { fontFamily: 'Onest-Medium', fontSize: 16, lineHeight: 22, maxHeight: 120, paddingVertical: space[3] },
  messages: { gap: space[2], paddingHorizontal: space[3], paddingVertical: space[3] },
  nameRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  notice: { gap: space[2] },
  send: { alignItems: 'center', borderRadius: 24, height: 48, justifyContent: 'center', width: 48 },
  sendError: { alignItems: 'center', flexDirection: 'row', gap: space[2], paddingHorizontal: space[4] },
  turnOn: {
    alignItems: 'center',
    alignSelf: 'stretch',
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: space[2],
    paddingLeft: space[3],
    paddingVertical: space[1],
  },
})
