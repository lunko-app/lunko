import Ionicons from '@expo/vector-icons/Ionicons'
import { Button } from 'heroui-native/button'
import { Chip } from 'heroui-native/chip'
import { Input } from 'heroui-native/input'
import { useEffect, useRef, useState } from 'react'
import { Alert, Pressable, ScrollView, type ScrollViewInstance, Text, View } from 'react-native'

import type { MessagingText } from '@/adapters/messaging/xmtp'
import { MIA_INBOX } from '@/core/config'
import { $cardForMia } from '@/features/chats/data-access/card-for-mia'
import { useConversation } from '@/features/chats/data-access/use-conversation'
import { useKeyboardOverlap } from '@/features/chats/data-access/use-keyboard-overlap'
import { ChatUiLivingCard } from '@/features/chats/ui/chat-ui-living-card'
import { ChatUiPaymentRequest } from '@/features/chats/ui/chat-ui-payment-request'
import { ChatUiReceipt } from '@/features/chats/ui/chat-ui-receipt'
import { ChatUiTextBubble } from '@/features/chats/ui/chat-ui-text-bubble'
import { BOT_LABEL, BOT_SERVER_LINE } from '@/features/chats/util/bot-lines'
import { assetLink, paidLink, parseChatLink } from '@/features/chats/util/chat-links'
import { PayUiReceipt } from '@/features/pay/ui/pay-ui-receipt'
import { PayUiVerifiedRequest } from '@/features/pay/ui/pay-ui-verified-request'
import type { PayRequest } from '@/features/pay/util/pay-request'
import { ShellUiNotice } from '@/features/shell/ui/shell-ui-notice'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { formatError } from '@/features/wallet/util/format-error'

/** What to do when the chat cannot reach the network. */
const CHECK_CONNECTION = 'Check your internet connection and try again.'

export function ChatsFeatureMia() {
  if (!MIA_INBOX) {
    return (
      <ShellUiPage>
        <ShellUiNotice description="Please try again later." status="warning" title="Mia is not available" />
      </ShellUiPage>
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

function MiaChat({ peer }: { peer: string }) {
  const { clear, retry, send, state, texts } = useConversation(peer)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  /** A card from the Lens that did not go out; "Try again" sends it again. */
  const [unsentCard, setUnsentCard] = useState<string | null>(null)
  const scroll = useRef<ScrollViewInstance>(null)
  const { onLayout: onKeyboardLayout, overlap: keyboardOverlap, ref: keyboardRef } = useKeyboardOverlap()

  // Keep the latest message in view when the keyboard opens or closes.
  useEffect(() => {
    scroll.current?.scrollToEnd({ animated: true })
  }, [keyboardOverlap])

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

  return (
    <View
      className="flex-1 bg-white dark:bg-black"
      onLayout={onKeyboardLayout}
      ref={keyboardRef}
      style={{ paddingBottom: keyboardOverlap }}
    >
      <MiaBanner onClear={texts.length > 0 ? () => confirmClear(clear) : undefined} />
      <ScrollView
        className="flex-1"
        contentContainerClassName="gap-2 px-3 py-3"
        onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: true })}
        ref={scroll}
      >
        {state.status === 'connecting' ? (
          <Text className="self-center text-xs text-neutral-500">Opening the chat…</Text>
        ) : null}
        {state.status === 'failed' ? (
          <View className="gap-2">
            <ShellUiNotice
              description={CHECK_CONNECTION}
              detail={state.error}
              status="danger"
              title="The chat did not open"
            />
            <Button variant="outline" onPress={retry}>
              Try again
            </Button>
          </View>
        ) : null}
        {state.status === 'ready' && texts.length === 0 ? (
          <View className="items-center gap-3 py-10">
            <Text className="text-center text-base text-neutral-700 dark:text-neutral-300">
              Mia writes in Japanese. Your phone translates her messages for you.
            </Text>
            <Button isDisabled={sending} onPress={() => void submit('👋')}>
              Say hi 👋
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
        <View className="gap-2 px-3">
          <ShellUiNotice description={CHECK_CONNECTION} detail={sendError} status="danger" title="Not sent" />
          {unsentCard ? (
            <Button variant="outline" onPress={() => $cardForMia.set(unsentCard)}>
              Try again
            </Button>
          ) : null}
        </View>
      ) : null}
      <View className="flex-row items-center gap-2 border-t border-neutral-200 px-3 py-2 dark:border-neutral-800">
        <View className="flex-1">
          <Input
            editable={state.status === 'ready' && !sending}
            onChangeText={setDraft}
            onSubmitEditing={() => void submit(draft)}
            placeholder="Message"
            returnKeyType="send"
            value={draft}
          />
        </View>
        <Button
          accessibilityLabel="Send"
          isDisabled={state.status !== 'ready' || sending || !draft.trim()}
          onPress={() => void submit(draft)}
        >
          <Ionicons color="#FFFFFF" name="send" size={18} />
        </Button>
      </View>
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
  const link = parseChatLink(text.text)
  if (link?.kind === 'asset') return <ChatUiLivingCard mint={link.mint} />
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

export function MiaAvatar({ size = 40 }: { size?: number }) {
  return (
    <View
      className="items-center justify-center rounded-full bg-violet-100 dark:bg-violet-900"
      style={{ height: size, width: size }}
    >
      <Text className="font-bold text-violet-700 dark:text-violet-200" style={{ fontSize: size * 0.42 }}>
        M
      </Text>
    </View>
  )
}

function confirmClear(clear: () => Promise<void>) {
  Alert.alert('Clear chat on this phone?', 'The messages disappear from this phone only.', [
    { style: 'cancel', text: 'Cancel' },
    { onPress: () => void clear(), style: 'destructive', text: 'Clear' },
  ])
}

function MiaBanner({ onClear }: { onClear?: () => void }) {
  return (
    <View className="flex-row items-center gap-3 border-b border-neutral-200 px-4 py-3 dark:border-neutral-800">
      <MiaAvatar />
      <View className="flex-1 gap-0.5">
        <View className="flex-row items-center gap-2">
          <Text className="text-base font-semibold text-neutral-900 dark:text-white">Mia</Text>
          <Chip color="accent" size="sm" variant="soft">
            {BOT_LABEL}
          </Chip>
        </View>
        <Text className="text-xs text-neutral-600 dark:text-neutral-400">{BOT_SERVER_LINE}</Text>
      </View>
      {onClear ? (
        <Pressable
          accessibilityLabel="Clear chat on this phone"
          accessibilityRole="button"
          hitSlop={12}
          onPress={onClear}
        >
          <Ionicons color="#6B7280" name="trash-outline" size={20} />
        </Pressable>
      ) : null}
    </View>
  )
}
