import { useRouter } from 'expo-router'
import type { WritableAtom } from 'nanostores'
import { type ReactNode, useEffect, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, Keyboard, Pressable, StyleSheet, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import type { MessagingText } from '@/adapters/messaging/xmtp'
import { useRevokedHere } from '@/features/account/data-access/revoked-here'
import { AccountUiRevokedHere } from '@/features/account/ui/account-ui-revoked-here'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { $outbox, outboxOf } from '@/features/chats/data-access/outbox'
import { $pendingChatSend, consumePendingChatSend } from '@/features/chats/data-access/pending-chat-send'
import { markChatSeen } from '@/features/chats/data-access/unread-count'
import { isReceiptOf, recoverUnsentTexts, sendReceiptOnce } from '@/features/chats/data-access/unsent-texts'
import { useConversation } from '@/features/chats/data-access/use-conversation'
import { useKeyboardOverlap } from '@/features/chats/data-access/use-keyboard-overlap'
import { ChatUiCheckBar } from '@/features/chats/ui/chat-ui-check-bar'
import { ChatUiLivingCard } from '@/features/chats/ui/chat-ui-living-card'
import { ChatUiMoneyBar } from '@/features/chats/ui/chat-ui-money-bar'
import { ChatUiOutgoing } from '@/features/chats/ui/chat-ui-outgoing'
import { ChatUiPaymentRequest } from '@/features/chats/ui/chat-ui-payment-request'
import { ChatUiReceipt } from '@/features/chats/ui/chat-ui-receipt'
import { ChatUiTextBubble } from '@/features/chats/ui/chat-ui-text-bubble'
import { ChatUiWalletAsk, ChatUiWalletShared } from '@/features/chats/ui/chat-ui-wallet-share'
import { assetLink, paidLink, parseChatLink, walletAskLink, walletLink } from '@/features/chats/util/chat-links'
import { parseCheckCommand, presetMatches } from '@/features/chats/util/check-command'
import { isBotHello } from '@/features/chats/util/bot-hello'
import { moneyName, readName } from '@/features/chats/util/display-name'
import { isFoundHello, readHello } from '@/features/chats/util/invite'
import { parseMoneyCommand } from '@/features/chats/util/money-command'
import { decisionRunner, type DecisionState, NO_DECISION } from '@/features/chats/util/request-decision'
import { setFeature, useFeatures, useLunkoPosition } from '@/features/my-lunko/data-access/features-store'
import { markFirstChatReplySeen } from '@/features/my-lunko/data-access/layout-store'
import { sendDrafts } from '@/features/pay/data-access/pending-payments'
import { PayUiReceipt } from '@/features/pay/ui/pay-ui-receipt'
import { PayUiSendSheet } from '@/features/pay/ui/pay-ui-send-sheet'
import { PayUiVerifiedRequest } from '@/features/pay/ui/pay-ui-verified-request'
import type { PayRequest } from '@/features/pay/util/pay-request'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button, LinkText } from '@/ui/button'
import { ChatBackground, useChatOnPhotoScrim } from '@/ui/chat-background'
import { Icon } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { Sheet } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

// One one-to-one chat: Mia's or a person's. Texts are end-to-end encrypted on the phone; incoming
// ones are translated on this phone. A message carries only an identifier: a Living Card,
// a payment request or a receipt is drawn from it.
//
// A request shows texts only: no cards, no payment requests, no
// links until the person accepts, and "Accept" / "Delete" in place of the composer.

interface SentReceipt {
  at: number
  signature: string
  /** Set when the receipt answers a Verified Request. */
  requestId?: string
}

/** How long after a new message the chat keeps following the end while its card loads. */
const FOLLOW_NEW_MESSAGE_MS = 4000
/**
 * A chat opens with about one screen of its newest messages drawn (six short ones fill a phone's screen); the
 * ones above, a card among them, are drawn right after, and older ones as the person scrolls to them.
 */
const MESSAGES_FIRST_DRAWN = 6

export interface ChatRequest {
  /** Resolves once the choice reached the server; a failure keeps the request open and says so. */
  onAccept: () => Promise<void>
  onDelete: () => Promise<void>
  /** "Block and report": a stranger's request is where spam comes from. */
  onReport?: { label: string; onPress: () => void }
}

export function ChatUiConversation({
  cardOutbox,
  empty,
  fromBot,
  header,
  peer,
  peerHandle,
  peerName,
  request,
}: {
  /** A card waiting to go out, by mint (Mia's chat: "Send to Mia" in the Lens). Sent once, then cleared. */
  cardOutbox?: WritableAtom<string | null>
  /** What an empty chat shows; it may offer a first message. */
  empty: (send: (text: string) => void, sending: boolean) => ReactNode
  fromBot: boolean
  /** The chat's top: back, avatar, name. `onClear` is set once there is something to clear. */
  header: (onClear?: () => void) => ReactNode
  peer: string
  /** The @name Edge confirmed for the other side, without the @; set in a chat with a person. */
  peerHandle?: string
  /** The name payment cards and receipts use for the other side. */
  peerName: string
  /** Set while the chat is a request from someone the person does not know yet. */
  request?: ChatRequest
}) {
  const copy = useCopy(CHATS_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { clear, deletable, deleteSend, loadingOlder, loadOlder, retry, retrySend, send, sendOnce, state, texts } =
    useConversation(peer)
  const revoked = useRevokedHere()
  const [draft, setDraft] = useState('')
  const [dismissedDraft, setDismissedDraft] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [askClear, setAskClear] = useState(false)
  // A request's "Accept" or "Delete" on its way, and the one that last failed: the button shows it is
  // working, and a choice that did not get through leaves the request open with a line that says so.
  const [decision, setDecision] = useState<DecisionState>(NO_DECISION)
  const [decide] = useState(() => decisionRunner(setDecision))
  // A transfer that was in the wallet when the app closed comes back first.
  const [sendOpen, setSendOpen] = useState(() => sendDrafts.waiting(peer) !== undefined)
  const [preferredSendMint, setPreferredSendMint] = useState<string | null>(null)
  const [initialSendAmount, setInitialSendAmount] = useState<string | null>(null)
  const features = useFeatures()
  const lunkoPosition = useLunkoPosition()
  const onPhotoScrim = useChatOnPhotoScrim()
  const scroll = useRef<FlatList<MessagingText>>(null)
  const { onLayout: onKeyboardLayout, overlap: keyboardOverlap, ref: keyboardRef } = useKeyboardOverlap()

  // Keep the latest message in view when the keyboard opens or closes. The list is drawn from the
  // newest message up, so the latest message is at offset 0.
  useEffect(() => {
    scroll.current?.scrollToOffset({ animated: true, offset: 0 })
  }, [keyboardOverlap])

  // A new message scrolls the chat to the end, and so does a card of it that finishes loading
  // right after. A card the person opens later ("Details") stays where it is, older messages read
  // while the person scrolls up leave them where they are, and a drag stops the following at once.
  // A text of mine still on its way stays last, so the newest message that came counts on its own.
  const followUntil = useRef(0)
  const newest = `${texts.findLast((text) => !text.delivery)?.id}|${texts.at(-1)?.id}`
  useEffect(() => {
    followUntil.current = Date.now() + FOLLOW_NEW_MESSAGE_MS
    if (state.status === 'ready') markChatSeen(peer)
  }, [peer, state.status, newest])

  // A waiting card goes out once, as soon as the chat is open. The message carries
  // only the asset's address. One that does not go out says so under itself, with "Try again".
  useEffect(() => {
    if (state.status !== 'ready' || !cardOutbox) return
    return cardOutbox.subscribe((mint) => {
      if (!mint) return
      cardOutbox.set(null)
      setSending(true)
      send(assetLink(mint))
        .catch((error: unknown) => console.warn('Message not sent:', formatError(error)))
        .finally(() => setSending(false))
    })
  }, [cardOutbox, send, state.status])

  /**
   * A confirmed transfer whose receipt did not reach the chat: the receipt goes out now. Its draft stays
   * until the server has the receipt (`forgetDraftOfDelivered`), so a receipt kept on the phone when the
   * app stopped is found first and never goes twice.
   */
  async function sendLateReceipt() {
    if (!sendDrafts.get(peer)?.signature) return
    await recoverUnsentTexts().catch(() => undefined)
    const draft = sendDrafts.get(peer)
    if (!draft?.signature) return
    const isReceipt = isReceiptOf(draft.signature)
    // Already in the chat, or on its way there: never a second receipt for one payment.
    const shown = texts.find(isReceipt)
    if (shown && !shown.delivery) {
      sendDrafts.clear(peer)
      return
    }
    if (shown || outboxOf($outbox.get(), peer).some(isReceipt)) return
    try {
      await send(paidLink(draft.signature, draft.request.cluster, draft.request.requestId))
    } catch (error) {
      console.warn('Receipt not sent:', formatError(error))
    }
  }
  useEffect(() => {
    if (state.status === 'ready' && !fromBot) void sendLateReceipt()
    // Once per opened chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.status])

  // The technical reason of a failure goes to the device log only.
  useEffect(() => {
    if (state.status === 'failed') console.warn('Chat did not open:', state.error)
  }, [state])

  const receipts: SentReceipt[] = texts.flatMap((text) => {
    const link = text.fromMe ? parseChatLink(text.text) : null
    return link?.kind === 'paid'
      ? [{ at: text.sentAt.getTime(), requestId: link.requestId, signature: link.signature }]
      : []
  })

  // Sending money needs a person with a confirmed @name, an accepted chat and Money on.
  const canSendMoney =
    !revoked && features.money && !fromBot && Boolean(peerHandle) && !request && state.status === 'ready'
  // A person with a name besides the @name: payments say "To <name>" with the @name beside it.
  const recipientName = peerHandle && peerName !== `@${peerHandle}` ? { handle: peerHandle, name: peerName } : undefined
  const links = texts.map((text) => ({ link: parseChatLink(text.text), text }))
  /** The Verified requests I sent here, by id: an incoming receipt is held against the one it answers. */
  const sentRequests = new Map(
    links.flatMap((item) =>
      item.text.fromMe && item.link?.kind === 'verified-request'
        ? [[item.link.request.requestId, item.link.request] as const]
        : [],
    ),
  )
  /** The newest address the other person shared here. */
  const theirs = links.findLast((item) => !item.text.fromMe && item.link?.kind === 'wallet')?.link
  const sharedAddress = theirs?.kind === 'wallet' ? theirs.address : null
  /** When this person last shared an address here: an ask before it counts as answered. */
  const lastShareAt = links.findLast((item) => item.text.fromMe && item.link?.kind === 'wallet')?.text.sentAt.getTime()

  // Consume a one-shot transfer handoff (`send 5 USDC @friend` typed in another chat).
  useEffect(() => {
    if (!canSendMoney) return
    return $pendingChatSend.subscribe((current) => {
      if (!current || current.peerInboxId !== peer) return
      const pending = consumePendingChatSend(peer)
      if (!pending) return
      setPreferredSendMint(pending.preferredMint)
      setInitialSendAmount(pending.amount)
      setSendOpen(true)
    })
  }, [canSendMoney, peer])

  const moneyCommand = !request ? parseMoneyCommand(draft, lang) : null
  const showMoneyBar = moneyCommand !== null && dismissedDraft !== draft
  const checkCommand =
    !request && !moneyCommand && features.lens && lunkoPosition !== 'off' ? parseCheckCommand(draft) : null
  const showCheckBar = checkCommand !== null && dismissedDraft !== draft

  async function sendAssetCard(mint: string) {
    if (sending) return
    setSending(true)
    try {
      await send(assetLink(mint))
      markFirstChatReplySeen()
      setDraft('')
      setDismissedDraft(null)
    } catch (error) {
      // The card stays in the chat as not sent, with "Try again"; the reason goes to the device log.
      console.warn('Message not sent:', formatError(error))
    } finally {
      setSending(false)
    }
  }

  async function submit(value: string) {
    const text = value.trim()
    if (!text || sending) return
    if (showCheckBar && checkCommand) {
      if (checkCommand.mint) {
        await sendAssetCard(checkCommand.mint)
        return
      }
      const exactPreset = presetMatches(checkCommand.query).find(
        (preset) =>
          preset.symbol.toLowerCase() === checkCommand.query.toLowerCase() ||
          preset.aliases.includes(checkCommand.query.toLowerCase()),
      )
      if (exactPreset) {
        await sendAssetCard(exactPreset.mint)
        return
      }
    }
    // The text shows in the chat at once and goes out in the background: the field is free for the
    // next one. A text that does not go out stays in the chat as not sent, with "Try again"; it never
    // comes back into the field.
    setDraft('')
    setDismissedDraft(null)
    await send(text).then(markFirstChatReplySeen, () => undefined)
  }

  const canSend = state.status === 'ready' && !sending && draft.trim().length > 0
  const newestFirst = [...texts].reverse()

  return (
    <View
      onLayout={onKeyboardLayout}
      ref={keyboardRef}
      style={[styles.frame, { backgroundColor: palette.canvas, paddingTop: insets.top }]}
    >
      <ChatBackground />
      <View
        style={
          onPhotoScrim
            ? { backgroundColor: alpha(palette.surface, 0.92), borderBottomColor: palette.border, borderBottomWidth: 1 }
            : undefined
        }
      >
        {header(texts.length > 0 ? () => setAskClear(true) : undefined)}
      </View>
      {/*
        Only the messages on screen and near it are drawn: a chat of a hundred messages opens as fast as
        one of ten. The list runs from the newest message up, so the chat opens at the newest; while it
        is short it stands at the top, under the header, as before.
      */}
      <FlatList
        contentContainerStyle={[styles.messages, styles.messagesFromTop]}
        data={newestFirst}
        initialNumToRender={MESSAGES_FIRST_DRAWN}
        inverted
        keyboardShouldPersistTaps="handled"
        keyExtractor={(text) => text.id}
        ListFooterComponent={
          request || state.status !== 'ready' || texts.length === 0 || loadingOlder ? (
            <>
              {/* Older messages on their way, above the oldest one shown. */}
              {loadingOlder ? <ActivityIndicator color={palette.text3} /> : null}
              {request ? <RequestNotice /> : null}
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
              {state.status === 'ready' && texts.length === 0 && !request ? (
                onPhotoScrim ? (
                  <Card style={styles.photoEmpty}>{empty((text) => void submit(text), sending)}</Card>
                ) : (
                  empty((text) => void submit(text), sending)
                )
              ) : null}
            </>
          ) : undefined
        }
        ListFooterComponentStyle={styles.listTop}
        onContentSizeChange={() => {
          if (Date.now() < followUntil.current) scroll.current?.scrollToOffset({ animated: true, offset: 0 })
        }}
        onScrollBeginDrag={() => {
          followUntil.current = 0
        }}
        // The list runs from the newest message up: its end is the oldest message shown.
        onEndReached={() => void loadOlder()}
        onEndReachedThreshold={0.5}
        ref={scroll}
        renderItem={({ item: text }) => (
          <ChatMessage
            fromBot={fromBot}
            lastShareAt={lastShareAt}
            onOpenSend={
              canSendMoney
                ? (mint?: string) => {
                    setPreferredSendMint(mint ?? null)
                    setInitialSendAmount(null)
                    setSendOpen(true)
                  }
                : undefined
            }
            onShare={async (address) => {
              await send(walletLink(address))
            }}
            onPaid={(signature) => send(paidLink(signature))}
            onPaidRequest={(signature, payRequest) =>
              send(paidLink(signature, payRequest.cluster, payRequest.requestId))
            }
            moneyName={moneyName(peerHandle, peerName)}
            deletable={deletable.has(text.id)}
            onDelete={deleteSend}
            onRetry={retrySend}
            peerHandle={peerHandle}
            peerName={peerName}
            receipts={receipts}
            recipientName={recipientName}
            request={Boolean(request)}
            sentRequests={sentRequests}
            text={text}
          />
        )}
        style={styles.flex}
        windowSize={11}
      />

      {revoked ? (
        // Nothing goes out from a revoked phone: the field gives way to the reason.
        <View style={[styles.decideArea, { paddingBottom: Math.max(insets.bottom, space[3]) }]}>
          <AccountUiRevokedHere />
        </View>
      ) : request ? (
        <View style={[styles.decideArea, { paddingBottom: Math.max(insets.bottom, space[3]) }]}>
          {decision.failed ? (
            <Txt accessibilityLiveRegion="polite" align="center" color={palette.mood.danger.text} variant="subhead">
              {decision.failed === 'accept' ? copy.acceptFailed : copy.deleteFailed}
            </Txt>
          ) : null}
          <View style={styles.decide}>
            <Button
              disabled={decision.deciding === 'accept'}
              kind="secondary"
              loading={decision.deciding === 'delete'}
              onPress={() => void decide('delete', request.onDelete)}
              style={styles.flex}
            >
              {copy.delete}
            </Button>
            <Button
              disabled={decision.deciding === 'delete'}
              loading={decision.deciding === 'accept'}
              onPress={() => void decide('accept', request.onAccept)}
              style={styles.flex}
            >
              {copy.accept}
            </Button>
          </View>
          {request.onReport ? (
            <View style={styles.decideLink}>
              <LinkText onPress={request.onReport.onPress}>{request.onReport.label}</LinkText>
            </View>
          ) : null}
        </View>
      ) : (
        <View
          style={{
            paddingBottom: keyboardOverlap > 0 ? keyboardOverlap + space[2] : Math.max(insets.bottom, space[2]),
          }}
        >
          {showMoneyBar && moneyCommand ? (
            <ChatUiMoneyBar
              command={moneyCommand}
              currentChatCanSendHere={canSendMoney}
              currentPeerHandle={peerHandle}
              onDismiss={() => setDismissedDraft(draft)}
              onOpenSendHere={(preferredMint, amount) => {
                Keyboard.dismiss()
                setDraft('')
                setDismissedDraft(null)
                setPreferredSendMint(preferredMint)
                setInitialSendAmount(amount)
                setSendOpen(true)
              }}
              onOpenSendToContact={(peerInboxId, preferredMint, amount) => {
                Keyboard.dismiss()
                setDraft('')
                setDismissedDraft(null)
                $pendingChatSend.set({ amount, peerInboxId, preferredMint })
                router.push({ params: { inbox: peerInboxId }, pathname: '/chats/person' })
              }}
              onOpenSwap={(params) => {
                Keyboard.dismiss()
                setDraft('')
                setDismissedDraft(null)
                router.push({
                  params: {
                    ...(params.amount ? { amount: params.amount } : {}),
                    kind: params.kind,
                    mint: params.mint,
                    side: params.side,
                    symbol: params.symbol,
                    ...(params.targetAmount ? { targetAmount: params.targetAmount } : {}),
                    opener: 'chats',
                  },
                  pathname: '/(wallet)/swap',
                })
              }}
              onPickRecipient={(handle) => {
                setDismissedDraft(null)
                setDraft((current) => `${current.trim()} @${handle}`)
              }}
            />
          ) : null}
          {showCheckBar && checkCommand ? (
            <ChatUiCheckBar
              command={checkCommand}
              onDismiss={() => setDismissedDraft(draft)}
              onPickExample={(symbol) => {
                const verb = lang === 'uk' ? 'перевір' : 'check'
                setDismissedDraft(null)
                setDraft(`Lunko, ${verb} ${symbol}`)
              }}
              onSelectMint={(mint) => void sendAssetCard(mint)}
            />
          ) : null}
          <View style={styles.composer}>
            {canSendMoney ? (
              <Pressable
                accessibilityLabel={copy.wallet.sendMoney}
                accessibilityRole="button"
                hitSlop={4}
                onPress={() => {
                  setPreferredSendMint(null)
                  setInitialSendAmount(null)
                  setSendOpen(true)
                }}
                style={({ pressed }) => [
                  styles.send,
                  { backgroundColor: palette.sunken, transform: [{ scale: pressed ? 0.94 : 1 }] },
                ]}
              >
                <Icon color={palette.text} name="currency-dollar" size={22} />
              </Pressable>
            ) : null}
            <View
              style={[
                styles.field,
                {
                  backgroundColor: palette.surface,
                  borderColor: showMoneyBar ? palette.money : showCheckBar ? palette.accent : palette.border,
                },
              ]}
            >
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
        </View>
      )}

      {canSendMoney && peerHandle ? (
        <PayUiSendSheet
          initialAmount={initialSendAmount}
          key={`${sendOpen ? 'open' : 'closed'}:${preferredSendMint ?? 'default'}:${initialSendAmount ?? ''}`}
          onAsk={async () => {
            // A second tap while the ask did not go out tries that one again; never a second ask.
            await sendOnce(walletAskLink())
          }}
          onClose={() => {
            setSendOpen(false)
            setPreferredSendMint(null)
            setInitialSendAmount(null)
            void sendLateReceipt()
          }}
          onSent={(signature, paid) =>
            // One receipt for one payment, however often "Check again" confirms it.
            sendReceiptOnce(peer, signature, paidLink(signature, paid.cluster, paid.requestId), texts, send)
          }
          open={sendOpen}
          peerHandle={peerHandle}
          peerInboxId={peer}
          peerName={recipientName?.name}
          preferredMint={preferredSendMint}
          sharedAddress={sharedAddress}
        />
      ) : null}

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

function RequestNotice() {
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  const tone = palette.mood.caution
  return (
    <View style={[styles.requestNotice, { backgroundColor: tone.tint }]}>
      <Icon color={tone.text} filled name="warning-circle" size={20} />
      <View style={styles.flex}>
        <Txt color={tone.text} variant="bodyStrong">
          {copy.requestTitle}
        </Txt>
        <Txt color={tone.text} variant="subhead">
          {copy.requestBody}
        </Txt>
      </View>
    </View>
  )
}

type ChatMessageProps = {
  fromBot: boolean
  lastShareAt: number | undefined
  /** The @name money cards put inside their sentences (`moneyName`). */
  moneyName: string
  /** Unset where this chat cannot send money: the shared address is then only shown. */
  onOpenSend: ((mint?: string) => void) | undefined
  onShare: (address: string) => Promise<void>
  onPaid: (signature: string) => Promise<void>
  onPaidRequest: (signature: string, request: PayRequest) => Promise<void>
  /** "Try again" and "Delete" on a message of mine that did not go out. */
  onRetry: (id: string) => void
  onDelete: (id: string) => void
  /** "Delete" can still cancel it: not while it is being handed to the server. */
  deletable: boolean
  /** The chat's confirmed @name, when it has one. */
  peerHandle: string | undefined
  peerName: string
  receipts: SentReceipt[]
  /** The person's own name with the @name it belongs to, for a payment card that names them. */
  recipientName: { handle: string; name: string } | undefined
  request: boolean
  /** The Verified requests I sent in this chat, by id. */
  sentRequests: ReadonlyMap<string, PayRequest>
  text: MessagingText
}

/** A message, and for one of mine that the server does not have yet, how it is doing. */
function ChatMessage(props: ChatMessageProps) {
  const { deletable, onDelete, onRetry, text } = props
  const message = <MessageBody {...props} />
  if (!text.fromMe || !text.delivery) return message
  return (
    <ChatUiOutgoing
      card={parseChatLink(text.text) !== null}
      delivery={text.delivery}
      onDelete={deletable ? () => onDelete(text.id) : undefined}
      onRetry={() => onRetry(text.id)}
    >
      {message}
    </ChatUiOutgoing>
  )
}

function MessageBody({
  fromBot,
  lastShareAt,
  moneyName: sayName,
  onOpenSend,
  onPaid,
  onPaidRequest,
  onShare,
  peerHandle,
  peerName,
  receipts,
  recipientName,
  request,
  sentRequests,
  text,
}: ChatMessageProps) {
  const features = useFeatures()
  // A message from another app of a kind LUNKO cannot show yet still says that something came.
  if (text.unsupported) return <UnsupportedLine />
  // A name message says nothing to a person: the chat keeps it as the name.
  if (readName(text.text) !== null) return null
  // A search's hello says nothing: the chat was not started by an invite.
  if (readHello(text.text)) return isFoundHello(text.text) ? null : <SystemLine text={text} />
  // "Say hi" to Mia carries the app's network; the person sees the wave they tapped.
  if (fromBot && isBotHello(text.text)) return <ChatUiTextBubble text={{ ...text, text: '👋' }} />
  const link = parseChatLink(text.text)
  // Before a request is accepted, nothing but text: no cards, no payment requests.
  if (request && (link || /lunko:\/\/|https?:\/\//i.test(text.text))) return <HiddenLine />
  // A card or a transfer of a feature switched off in My LUNKO is not lost: one line says how to
  // see it.
  if (link?.kind === 'asset') {
    return features.lens ? <ChatUiLivingCard mint={link.mint} onSend={onOpenSend} /> : <TurnOnLine feature="lens" />
  }
  const money =
    link?.kind === 'verified-request' ||
    link?.kind === 'request' ||
    link?.kind === 'paid' ||
    link?.kind === 'wallet-ask' ||
    link?.kind === 'wallet'
  if (money && !features.money) return <TurnOnLine feature="money" />
  // A bot never asks for or gets an address: in its chat these stay plain text.
  if (link?.kind === 'wallet-ask' && !fromBot) {
    return (
      <ChatUiWalletAsk
        fromMe={text.fromMe}
        onShare={onShare}
        peerName={sayName}
        shared={lastShareAt !== undefined && lastShareAt >= text.sentAt.getTime()}
      />
    )
  }
  if (link?.kind === 'wallet' && !fromBot) {
    return (
      <ChatUiWalletShared
        address={link.address}
        fromMe={text.fromMe}
        onSend={onOpenSend ? () => onOpenSend() : undefined}
        peerName={sayName}
      />
    )
  }
  if (link?.kind === 'verified-request' && !text.fromMe) {
    const paid = receipts.find((receipt) => receipt.requestId === link.request.requestId)
    // The chat's name goes on the card only when the request is for the @name this chat confirmed.
    const name = recipientName?.handle === link.request.handle ? recipientName.name : undefined
    return (
      <PayUiVerifiedRequest
        onPaid={onPaidRequest}
        paidSignature={paid?.signature}
        recipientName={name}
        request={link.request}
      />
    )
  }
  if (link?.kind === 'request' && !text.fromMe) {
    const paid = receipts.find((receipt) => !receipt.requestId && receipt.at >= text.sentAt.getTime())
    return (
      <ChatUiPaymentRequest
        amountSol={link.amountSol}
        fromName={sayName}
        lamports={link.lamports}
        onPaid={onPaid}
        paidSignature={paid?.signature}
        recipient={link.recipient}
      />
    )
  }
  if (link?.kind === 'paid' && link.requestId) {
    // An incoming receipt is held against the request it answers; mine was checked before I paid.
    const against = text.fromMe ? undefined : { peerHandle, request: sentRequests.get(link.requestId) }
    return (
      <PayUiReceipt
        against={against}
        cluster={link.cluster}
        fromMe={text.fromMe}
        peerName={peerName}
        signature={link.signature}
      />
    )
  }
  if (link?.kind === 'paid') {
    return <ChatUiReceipt fromMe={text.fromMe} peerName={peerName} signature={link.signature} />
  }
  return <ChatUiTextBubble text={text} />
}

/** The first message of a chat that began with an invite. */
function SystemLine({ text }: { text: MessagingText }) {
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  const onPhotoScrim = useChatOnPhotoScrim()
  return (
    <View
      style={[
        styles.system,
        onPhotoScrim ? [styles.systemPill, { backgroundColor: alpha(palette.surface, 0.9) }] : null,
      ]}
    >
      <Icon color={palette.text3} name="qr-code" size={14} />
      <Txt tone="tertiary" variant="footnote">
        {copy.viaInvite}
      </Txt>
      <Txt tabular tone="tertiary" variant="footnote">
        {`${String(text.sentAt.getHours()).padStart(2, '0')}:${String(text.sentAt.getMinutes()).padStart(2, '0')}`}
      </Txt>
    </View>
  )
}

function HiddenLine() {
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  return (
    <View style={[styles.turnOn, { backgroundColor: palette.sunken }]}>
      <Icon color={palette.text2} name="eye-slash" size={18} />
      <Txt style={styles.flex} tone="secondary" variant="subhead">
        {copy.hiddenUntilAccepted}
      </Txt>
    </View>
  )
}

function UnsupportedLine() {
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  return (
    <View style={[styles.turnOn, { backgroundColor: palette.sunken }]}>
      <Icon color={palette.text2} name="chat-text" size={18} />
      <Txt style={styles.flex} tone="secondary" variant="subhead">
        {copy.unsupportedMessage}
      </Txt>
    </View>
  )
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

const styles = StyleSheet.create({
  composer: {
    alignItems: 'flex-end',
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[3],
    paddingTop: space[2],
  },
  decide: { flexDirection: 'row', gap: space[3] },
  decideArea: { gap: space[2], paddingHorizontal: space[4], paddingTop: space[3] },
  decideLink: { alignItems: 'center' },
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
  input: { fontFamily: 'Onest-Medium', fontSize: 16, lineHeight: 22, maxHeight: 120, paddingVertical: space[3] },
  messages: { gap: space[2], paddingHorizontal: space[3], paddingVertical: space[3] },
  // The list is drawn upside down: the end of its content is the top of the screen.
  messagesFromTop: { flexGrow: 1, justifyContent: 'flex-end' },
  listTop: { gap: space[2] },
  notice: { gap: space[2] },
  photoEmpty: { marginVertical: space[4] },
  requestNotice: {
    alignItems: 'flex-start',
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: space[3],
    padding: space[3],
  },
  send: { alignItems: 'center', borderRadius: 24, height: 48, justifyContent: 'center', width: 48 },
  system: {
    alignItems: 'center',
    alignSelf: 'center',
    flexDirection: 'row',
    gap: space[1],
    paddingVertical: space[1],
  },
  systemPill: {
    borderRadius: radius.pill,
    paddingHorizontal: space[3],
  },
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
