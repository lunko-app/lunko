import { useStore } from '@nanostores/react'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Keyboard, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { $account } from '@/features/account/data-access/account-store'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { $pendingChatSend } from '@/features/chats/data-access/pending-chat-send'
import { useKeyboardOverlap } from '@/features/chats/data-access/use-keyboard-overlap'
import { ChatUiMoneyBar } from '@/features/chats/ui/chat-ui-money-bar'
import { parseMoneyCommand } from '@/features/chats/util/money-command'
import {
  type CommunitySpaceItem,
  sendSpaceEntry,
  type SpaceFeedEntry,
  useSpaceEntries,
} from '@/features/spaces/data-access/spaces-directory'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import { NothingLeavesInfoButton, SeekerPill, SpaceTopBar } from '@/features/spaces/ui/space-pills'
import { NVDAX_MAINNET_MINT, SKR_MAINNET_MINT } from '@/features/spaces/util/channel-pay'
import { evaluateSeekerGate } from '@/features/spaces/util/seeker-gate'
import { useWalletLink } from '@/features/wallet/data-access/use-wallet-link'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Avatar, initials } from '@/ui/avatar'
import { IconButton } from '@/ui/button'
import { ChatBackground } from '@/ui/chat-background'
import { Icon } from '@/ui/icon'
import { alpha, MoneyLookScope, radius, space, usePalette } from '@/ui/look'
import { Card } from '@/ui/surface'
import { MessageTxt, textStyle, Txt } from '@/ui/text'

// Screen 1.3: Closed Encrypted Group Chat (T-227 Gate 1, T-183 / P-22; DECISIONS P-16, C-135, C-143, C-144).
// Displays verified member display names / `.skr` badges without exposing wallet addresses, supports
// per-reader on-device translation preserving tickers (`SKR`, `NVDAx`) + `Original` toggle, renders
// in-chat tip receipts under `<MoneyLookScope>`, offers `Lunko, check SKR`, and enforces `nothingLeaves`.

const SAMPLE_TRANSLATIONS: Readonly<Record<string, Readonly<Record<'uk' | 'en', string>>>> = {
  'entry-lb-1': {
    en: 'Anyone checked SKR pool depth today? Volume is holding steady.',
    uk: 'Хто дивився ліквідність SKR сьогодні? Обсяг тримається рівно.',
  },
  'entry-sb-1': {
    en: 'Anyone checked SKR pool depth today? Volume is holding steady.',
    uk: 'Хто дивився ліквідність SKR сьогодні? Обсяг тримається рівно.',
  },
}

function formatClockTime(ms: number): string {
  const date = new Date(ms)
  const h = String(date.getHours()).padStart(2, '0')
  const m = String(date.getMinutes()).padStart(2, '0')
  return `${h}:${m}`
}

export function SpaceGroupChatView({ onBack, space: item }: { onBack: () => void; space: CommunitySpaceItem }) {
  const copy = useCopy(SPACES_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const { onLayout: onKeyboardLayout, overlap: keyboardOverlap, ref: keyboardRef } = useKeyboardOverlap()
  const entries = useSpaceEntries(item.conversationId)
  const account = useStore($account)
  const walletLink = useWalletLink()

  const [draft, setDraft] = useState('')
  const [dismissedDraft, setDismissedDraft] = useState<string | null>(null)
  const [showOriginalIds, setShowOriginalIds] = useState<Record<string, boolean>>({})
  const moneyCommand = parseMoneyCommand(draft)
  const showMoneyBar = moneyCommand !== null && dismissedDraft !== draft

  const ownVerdict = evaluateSeekerGate(
    item.metadata.access,
    Boolean(walletLink.linked),
    walletLink.identity.data ?? null,
  )
  const isSeekerSpace = item.metadata.access === 'seeker_sgt' || item.metadata.access === 'seeker_sgt_or_skr'

  const selfName =
    account.status === 'ready' ? account.profile.displayName?.trim() || `@${account.profile.handle}` : 'Me'

  async function handleSend() {
    const text = draft.trim()
    if (!text) return
    setDraft('')
    await sendSpaceEntry({
      authorName: selfName,
      space: item,
      text,
      verifiedSeekerBadge: ownVerdict.hasVerifiedSeekerBadge,
      verifiedSkr: ownVerdict.verifiedSkr,
    })
  }

  function openTokenCard(symbol: 'SKR' | 'NVDAx') {
    router.push({
      params:
        symbol === 'NVDAx'
          ? { kind: 'stock', mint: NVDAX_MAINNET_MINT, name: 'NVIDIA xStock', symbol: 'NVDAx' }
          : { kind: 'token', mint: SKR_MAINNET_MINT, name: 'Seeker', symbol: 'SKR' },
      pathname: '/(wallet)/asset',
    })
  }

  return (
    <View onLayout={onKeyboardLayout} ref={keyboardRef} style={[styles.root, { backgroundColor: palette.canvas }]}>
      <SpaceTopBar
        backLabel={chatsCopy.back}
        leading={<Avatar label={initials(item.metadata.title)} seed={item.conversationId} size={38} />}
        onBack={onBack}
        subtitle={`${item.memberCount} · ${copy.list.encryptedShort}`}
        title={item.metadata.title}
        trailing={
          <>
            {isSeekerSpace ? <SeekerPill label={copy.list.seekerBadge} /> : null}
            <NothingLeavesInfoButton active={item.metadata.nothingLeaves} scopeId={item.conversationId} />
          </>
        }
      />

      <View style={styles.chatArea}>
        <ChatBackground />
        <ScrollView contentContainerStyle={styles.messagesContent} keyboardShouldPersistTaps="handled">
          <View style={[styles.dayPill, { backgroundColor: alpha(palette.surface, 0.85) }]}>
            <Txt tone="secondary" variant="caption" weight={600}>
              {copy.groupChat.today}
            </Txt>
          </View>

          {item.metadata.nothingLeaves ? (
            <View
              style={[
                styles.shieldBanner,
                { backgroundColor: alpha(palette.surface, 0.88), borderColor: palette.border },
              ]}
            >
              <Icon color={palette.accentText} name="shield-check" size={15} />
              <Txt style={styles.flex} tone="secondary" variant="caption">
                {`${copy.nothingLeaves.title} · ${copy.nothingLeaves.copyDisabledNotice}`}
              </Txt>
            </View>
          ) : null}

          {entries.map((entry) => (
            <GroupEntryBubble
              copy={copy}
              entry={entry}
              key={entry.id}
              lang={lang === 'uk' ? 'uk' : 'en'}
              nothingLeaves={item.metadata.nothingLeaves}
              onToggleOriginal={() => setShowOriginalIds((prev) => ({ ...prev, [entry.id]: !prev[entry.id] }))}
              showingOriginal={Boolean(showOriginalIds[entry.id])}
            />
          ))}
        </ScrollView>

        <View
          style={[
            styles.bottomChrome,
            {
              backgroundColor: palette.surface,
              borderTopColor: palette.border,
              paddingBottom: Math.max(insets.bottom, keyboardOverlap, space[2]),
            },
          ]}
        >
          {showMoneyBar && moneyCommand ? (
            <ChatUiMoneyBar
              command={moneyCommand}
              currentChatCanSendHere={false}
              onDismiss={() => setDismissedDraft(draft)}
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
                  },
                  pathname: '/(wallet)/swap',
                })
              }}
              onPickRecipient={(handle) => {
                setDismissedDraft(null)
                setDraft((current) => `${current.trim()} @${handle}`)
              }}
            />
          ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => openTokenCard('SKR')}
              style={[
                styles.lunkoCheckBar,
                {
                  backgroundColor: palette.accentTint,
                  borderColor: alpha(palette.accentFill, 0.25),
                },
              ]}
            >
              <View style={[styles.skrDot, { backgroundColor: palette.canvas }]}>
                <Txt variant="caption" weight={700}>
                  S
                </Txt>
              </View>
              <Txt color={palette.accentText} numberOfLines={1} style={styles.flex} variant="subhead" weight={600}>
                {copy.groupChat.checkTokenPrompt('SKR')}
              </Txt>
              <View style={[styles.openCardBadge, { backgroundColor: palette.mood.calm.tint }]}>
                <Txt color={palette.mood.calm.text} variant="caption" weight={700}>
                  {copy.groupChat.openCard}
                </Txt>
              </View>
            </Pressable>
          )}

          <View style={styles.composerRow}>
            <View style={[styles.inputBox, { backgroundColor: palette.sunken, borderColor: palette.border }]}>
              <TextInput
                accessibilityLabel={copy.groupChat.messagePlaceholder}
                onChangeText={setDraft}
                onSubmitEditing={() => void handleSend()}
                placeholder={copy.groupChat.messagePlaceholder}
                placeholderTextColor={palette.text3}
                returnKeyType="send"
                selectionColor={palette.accent}
                style={[styles.input, textStyle('body', 400), { color: palette.text }]}
                value={draft}
              />
            </View>
            <IconButton
              accessibilityLabel={copy.groupChat.send}
              disabled={!draft.trim()}
              icon="arrow-up"
              onPress={() => void handleSend()}
              tinted
            />
          </View>
        </View>
      </View>
    </View>
  )
}

function GroupEntryBubble({
  copy,
  entry,
  lang,
  nothingLeaves,
  onToggleOriginal,
  showingOriginal,
}: {
  copy: (typeof SPACES_COPY)['en']
  entry: SpaceFeedEntry
  lang: 'en' | 'uk'
  nothingLeaves: boolean
  onToggleOriginal: () => void
  showingOriginal: boolean
}) {
  const palette = usePalette()

  if (entry.tipReceipt) {
    return (
      <View style={styles.peerWrap}>
        <View style={styles.authorRow}>
          <Txt color={palette.accentText} variant="caption" weight={700}>
            {entry.authorSkr ? `${entry.authorName} · ${entry.authorSkr}` : entry.authorName}
          </Txt>
        </View>
        <MoneyLookScope>
          <TipReceiptCard
            amount={entry.tipReceipt.amount}
            confirmedText={copy.groupChat.confirmedAt(entry.tipReceipt.confirmedClock)}
            currency={entry.tipReceipt.currency}
            title={copy.groupChat.tipReceiptTitle}
          />
        </MoneyLookScope>
      </View>
    )
  }

  const pair = SAMPLE_TRANSLATIONS[entry.id]
  const canTranslate = Boolean(pair && entry.sourceLanguage !== lang)
  const displayedText = canTranslate && !showingOriginal && pair ? pair[lang] : entry.text

  if (entry.fromMe) {
    return (
      <View style={[styles.meBubble, { backgroundColor: palette.accent }]}>
        <MessageTxt color={palette.onAccent} selectable={!nothingLeaves}>
          {displayedText}
        </MessageTxt>
        <Txt align="right" color={alpha(palette.onAccent, 0.78)} tabular variant="caption">
          {formatClockTime(entry.sentAtMs)}
        </Txt>
      </View>
    )
  }

  return (
    <View style={[styles.peerBubble, { backgroundColor: palette.surface, borderColor: palette.border }]}>
      <View style={styles.authorRow}>
        <Txt color={palette.accentText} variant="caption" weight={700}>
          {entry.authorSkr ? `${entry.authorName} · ${entry.authorSkr}` : entry.authorName}
        </Txt>
        {entry.authorSeekerVerified ? <SeekerPill label={copy.list.seekerBadge} /> : null}
      </View>
      <MessageTxt selectable={!nothingLeaves}>{displayedText}</MessageTxt>
      <View style={styles.metaFooter}>
        <Txt tabular tone="tertiary" variant="caption">
          {formatClockTime(entry.sentAtMs)}
        </Txt>
        {canTranslate ? (
          <Pressable accessibilityRole="button" hitSlop={8} onPress={onToggleOriginal}>
            <Txt tone="accent" variant="caption" weight={600}>
              {showingOriginal
                ? `· ${copy.groupChat.showTranslation}`
                : `· ${copy.groupChat.translated} · ${copy.groupChat.showOriginal}`}
            </Txt>
          </Pressable>
        ) : null}
      </View>
    </View>
  )
}

function TipReceiptCard({
  amount,
  confirmedText,
  currency,
  title,
}: {
  amount: string
  confirmedText: string
  currency: string
  title: string
}) {
  const palette = usePalette()
  return (
    <Card style={styles.receiptCard}>
      <View style={styles.receiptHead}>
        <Icon color={palette.text2} name="shield-check" size={16} />
        <Txt tone="secondary" variant="caption" weight={600}>
          {title}
        </Txt>
      </View>
      <Txt tabular variant="title2">
        {`${amount} ${currency}`}
      </Txt>
      <View style={[styles.confirmedBadge, { backgroundColor: palette.mood.calm.tint }]}>
        <Icon color={palette.mood.calm.text} filled name="check-circle" size={14} />
        <Txt color={palette.mood.calm.text} tabular variant="caption" weight={700}>
          {confirmedText}
        </Txt>
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  authorRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  bottomChrome: {
    borderTopWidth: 1,
    gap: space[2],
    paddingHorizontal: space[3],
    paddingTop: space[2],
  },
  chatArea: { flex: 1 },
  composerRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  confirmedBadge: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: space[2] + 2,
    paddingVertical: 4,
  },
  dayPill: {
    alignSelf: 'center',
    borderRadius: radius.pill,
    paddingHorizontal: space[3],
    paddingVertical: 4,
  },
  flex: { flex: 1 },
  input: { minHeight: 44, paddingHorizontal: space[3], paddingVertical: space[2] },
  inputBox: { borderRadius: radius.pill, borderWidth: 1, flex: 1 },
  lunkoCheckBar: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    minHeight: 44,
    paddingHorizontal: space[3],
    paddingVertical: 6,
  },
  meBubble: {
    alignSelf: 'flex-end',
    borderRadius: radius.card,
    gap: 4,
    maxWidth: '84%',
    paddingHorizontal: space[3] + 2,
    paddingVertical: space[2] + 2,
  },
  messagesContent: { gap: space[3], padding: space[3] },
  metaFooter: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  openCardBadge: {
    borderRadius: radius.pill,
    paddingHorizontal: space[2] + 2,
    paddingVertical: 4,
  },
  peerBubble: {
    alignSelf: 'flex-start',
    borderRadius: radius.card,
    borderWidth: 1,
    gap: 6,
    maxWidth: '86%',
    paddingHorizontal: space[3] + 2,
    paddingVertical: space[2] + 2,
  },
  peerWrap: { alignSelf: 'flex-start', gap: 6, width: '86%' },
  receiptCard: { gap: space[2] },
  receiptHead: { alignItems: 'center', flexDirection: 'row', gap: 6 },
  root: { flex: 1 },
  shieldBanner: {
    alignItems: 'center',
    borderRadius: radius.card,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  skrDot: {
    alignItems: 'center',
    borderRadius: 12,
    height: 24,
    justifyContent: 'center',
    width: 24,
  },
})
