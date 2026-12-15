import { useStore } from '@nanostores/react'
import { useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'

import { canRoleAuthorContent, publicSpaceDisclosureKind } from '@/adapters/messaging/port'
import { $account } from '@/features/account/data-access/account-store'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { useOpenAsset } from '@/features/market/use-open-asset'
import { formatTokenAmount } from '@/features/pay/pay-copy'
import {
  $channelSubscriptions,
  addEntryComment,
  channelPayee,
  type CommunitySpaceItem,
  localizedSpaceDescription,
  type PaidPriceOption,
  sendSpaceEntry,
  type SpaceFeedEntry,
  useEntryComments,
  useSpaceEntries,
} from '@/features/spaces/data-access/spaces-directory'
import { useSpaceFiatEstimate } from '@/features/spaces/data-access/use-space-fiat-estimate'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import { SpaceChannelPayReview } from '@/features/spaces/ui/space-channel-pay-review'
import {
  NothingLeavesInfoButton,
  SamplePill,
  SeekerPill,
  SpaceStatusPill,
  SpaceTopBar,
} from '@/features/spaces/ui/space-pills'
import {
  computeSubscriptionExpiryMs,
  evaluateSubscriptionState,
  formatDayMonth,
  formatPaidConfigHumanAmount,
  isTokenizedStockPayMint,
  NVDAX_MAINNET_MINT,
  SKR_MAINNET_MINT,
  type SpacePayAssetCode,
} from '@/features/spaces/util/channel-pay'
import { sampleTranslation } from '@/features/spaces/util/sample-translation'
import { approxFiat } from '@/i18n/currency'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Segmented } from '@/ui/controls'
import { Icon } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { InfoButton, Sheet } from '@/ui/sheet'
import { Card, Screen, Well } from '@/ui/surface'
import { MessageTxt, textStyle, Txt } from '@/ui/text'

// A paid closed channel's price card, and the feed of a subscribed or public channel. A channel
// whose data names no payee cannot be paid: its pay and renew buttons stay off, with one plain line.
// Sample channels, their posts and comments carry a "Sample" label.

export function SpaceChannelView({ onBack, space: item }: { onBack: () => void; space: CommunitySpaceItem }) {
  const subscriptions = useStore($channelSubscriptions)
  const record = subscriptions[item.conversationId]
  const [nowMs] = useState(() => Date.now())
  const subState = evaluateSubscriptionState(record, nowMs)

  const defaultOptions: readonly PaidPriceOption[] =
    item.priceOptions && item.priceOptions.length > 0
      ? item.priceOptions
      : item.metadata.paid
        ? (() => {
            const formatted = formatPaidConfigHumanAmount(item.metadata.paid)
            return [
              {
                assetCode: (formatted.code as SpacePayAssetCode) || 'SKR',
                humanAmount: formatted.amount,
                mint: item.metadata.paid.mint,
              },
            ]
          })()
        : []

  const [selectedIndex, setSelectedIndex] = useState(0)
  const [reviewingPayment, setReviewingPayment] = useState(false)
  const selectedOption = defaultOptions[selectedIndex] ?? defaultOptions[0]

  const isCreator = item.selfRole === 'superadmin' || item.selfRole === 'admin'
  const isPaidGateLocked = item.metadata.access === 'paid_solana_pay' && !isCreator && subState.phase === 'unsubscribed'

  if (reviewingPayment && selectedOption) {
    return (
      <SpaceChannelPayReview
        onBack={() => setReviewingPayment(false)}
        onPaid={() => setReviewingPayment(false)}
        option={selectedOption}
        space={item}
      />
    )
  }

  if (isPaidGateLocked) {
    return (
      <ChannelPriceShowcase
        onBack={onBack}
        onReviewPayment={() => setReviewingPayment(true)}
        onSelectIndex={setSelectedIndex}
        options={defaultOptions}
        selectedIndex={selectedIndex}
        space={item}
      />
    )
  }

  return (
    <SubscribedOrPublicChannelFeed
      isCreator={isCreator}
      onBack={onBack}
      onRenew={() => setReviewingPayment(true)}
      primaryOption={selectedOption}
      space={item}
      subPhase={subState.phase}
      subRecord={record}
    />
  )
}

function ChannelPriceShowcase({
  onBack,
  onReviewPayment,
  onSelectIndex,
  options,
  selectedIndex,
  space: item,
}: {
  onBack: () => void
  onReviewPayment: () => void
  onSelectIndex: (index: number) => void
  options: readonly PaidPriceOption[]
  selectedIndex: number
  space: CommunitySpaceItem
}) {
  const copy = useCopy(SPACES_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()

  const creatorLabel = creatorLine(item)
  const payee = channelPayee(item)

  const periodDays = item.metadata.paid?.periodDays
  const selected = options[selectedIndex]

  return (
    <View style={[styles.root, { backgroundColor: palette.canvas }]}>
      <SpaceTopBar
        backLabel={chatsCopy.back}
        onBack={onBack}
        title={copy.kinds.closedChannel}
        trailing={
          <InfoButton
            accessibilityLabel={copy.kinds.closedChannel}
            body={copy.paidChannel.honestyOfflineAdmission}
            title={copy.kinds.closedChannel}
          />
        }
      />
      <Screen scroll>
        <Card style={styles.card}>
          <View style={styles.headRow}>
            <View style={[styles.iconBox, { backgroundColor: palette.accentTint }]}>
              <Icon color={palette.accentText} name="megaphone" size={24} />
            </View>
            <View style={styles.headText}>
              <Txt variant="title3">{item.metadata.title}</Txt>
              <View style={styles.metaRow}>
                <Icon color={palette.text3} name="lock" size={13} />
                <Txt tone="secondary" variant="footnote">
                  {creatorLabel ? copy.paidChannel.creatorLine(creatorLabel) : copy.list.encryptedShort}
                </Txt>
              </View>
            </View>
            {item.isSample ? <SamplePill /> : null}
          </View>

          {localizedSpaceDescription(item, lang) ? (
            <Txt tone="secondary" variant="body">
              {localizedSpaceDescription(item, lang)}
            </Txt>
          ) : null}
        </Card>

        <View style={styles.selectorSection}>
          <Txt tone="secondary" variant="footnote" weight={600}>
            {periodDays !== null ? copy.paidChannel.chooseAsset30d : copy.paidChannel.chooseAssetOneTime}
          </Txt>
          <View style={styles.optionList}>
            {options.map((opt, idx) => (
              <PriceOptionRow
                key={opt.assetCode}
                onPress={() => onSelectIndex(idx)}
                option={opt}
                selected={idx === selectedIndex}
              />
            ))}
          </View>
        </View>

        {selected && (selected.assetCode === 'NVDAx' || isTokenizedStockPayMint(selected.mint)) ? (
          <Well style={styles.stockClaimBox}>
            <Icon color={palette.text2} name="info" size={16} />
            <Txt style={styles.flex} tone="secondary" variant="footnote">
              {copy.paidChannel.tokenizedStockClaim}
            </Txt>
          </Well>
        ) : null}

        <View style={styles.trustList}>
          <TrustLine text={copy.paidChannel.trustEncrypted} />
          <TrustLine text={copy.paidChannel.trustDirectPayout} />
          <TrustLine text={copy.paidChannel.trustInstantAccess} />
        </View>

        {!payee ? (
          <Txt tone="secondary" variant="footnote">
            {copy.paidChannel.noPayee}
          </Txt>
        ) : null}
        <Button disabled={!selected || !payee} kind="money" onPress={onReviewPayment}>
          {copy.paidChannel.reviewPayment}
        </Button>
      </Screen>
    </View>
  )
}

function PriceOptionRow({
  onPress,
  option,
  selected,
}: {
  onPress: () => void
  option: PaidPriceOption
  selected: boolean
}) {
  const lang = useUiLanguage()
  const palette = usePalette()
  const fiat = useSpaceFiatEstimate(option.assetCode, option.humanAmount)

  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={[
        styles.optionRow,
        {
          backgroundColor: selected ? palette.accentTint : palette.surface,
          borderColor: selected ? palette.accent : palette.border,
        },
      ]}
    >
      <View style={[styles.assetBadge, { backgroundColor: palette.sunken }]}>
        <Txt variant="subhead" weight={700}>
          {option.assetCode.slice(0, 1)}
        </Txt>
      </View>
      <Txt style={styles.flex} tabular variant="bodyStrong">
        {`${formatTokenAmount(option.humanAmount, lang)} ${option.assetCode}`}
      </Txt>
      {fiat ? (
        <Txt tabular tone="secondary" variant="subhead">
          {approxFiat(fiat.value, fiat.currency, lang)}
        </Txt>
      ) : null}
    </Pressable>
  )
}

function TrustLine({ text }: { text: string }) {
  const palette = usePalette()
  return (
    <View style={styles.trustRow}>
      <Icon color={palette.mood.calm.text} name="check" size={16} />
      <Txt style={styles.flex} tone="secondary" variant="footnote">
        {text}
      </Txt>
    </View>
  )
}

function SubscribedOrPublicChannelFeed({
  isCreator,
  onBack,
  onRenew,
  primaryOption,
  space: item,
  subPhase,
  subRecord,
}: {
  isCreator: boolean
  onBack: () => void
  onRenew: () => void
  primaryOption?: PaidPriceOption
  space: CommunitySpaceItem
  subPhase: 'unsubscribed' | 'active' | 'expiring_soon' | 'expired'
  subRecord?: { expiresAtMs: number | null; humanAmount: string; assetCode: SpacePayAssetCode }
}) {
  const copy = useCopy(SPACES_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  // Null while Market is switched off in My LUNKO: then the tickers stay plain labels.
  const openAsset = useOpenAsset()
  const account = useStore($account)
  const entries = useSpaceEntries(item.conversationId)

  const [creatorPreviewMode, setCreatorPreviewMode] = useState<'active' | 'expired'>('active')
  const [postDraft, setPostDraft] = useState('')
  const [postFailed, setPostFailed] = useState(false)
  const payee = channelPayee(item)
  const [openCommentsEntryId, setOpenCommentsEntryId] = useState<string | null>(null)
  const [mountedAtMs] = useState(() => Date.now())

  const isPublicChannel = publicSpaceDisclosureKind(item.metadata) === 'public_channel'
  const isPaidChannel = item.metadata.access === 'paid_solana_pay'
  const canPost = canRoleAuthorContent(item.selfRole, 'channel')

  const previewExpiryMs =
    subRecord?.expiresAtMs ?? computeSubscriptionExpiryMs(mountedAtMs, item.metadata.paid?.periodDays ?? 30)
  const dayMonth = previewExpiryMs !== null ? formatDayMonth(previewExpiryMs) : formatDayMonth(mountedAtMs)

  const effectiveExpired = subPhase === 'expired' || (isCreator && isPaidChannel && creatorPreviewMode === 'expired')

  // The price comes from the channel or from the person's own payment, never a guess.
  const priceSummary = primaryOption
    ? `${formatTokenAmount(primaryOption.humanAmount, lang)} ${primaryOption.assetCode}`
    : subRecord
      ? `${formatTokenAmount(subRecord.humanAmount, lang)} ${subRecord.assetCode}`
      : null

  const selfName =
    account.status === 'ready' ? account.profile.displayName?.trim() || `@${account.profile.handle}` : 'Me'

  async function handlePublishPost() {
    const trimmed = postDraft.trim()
    if (!trimmed || !canPost) return
    setPostDraft('')
    setPostFailed(false)
    try {
      await sendSpaceEntry({
        authorName: selfName,
        space: item,
        text: trimmed,
      })
    } catch {
      // Not sent: the draft comes back, and the screen says so.
      setPostDraft((current) => current || trimmed)
      setPostFailed(true)
    }
  }

  return (
    <View style={[styles.root, { backgroundColor: palette.canvas }]}>
      <SpaceTopBar
        backLabel={chatsCopy.back}
        onBack={onBack}
        title={item.metadata.title}
        trailing={
          <>
            {item.isSample ? <SamplePill /> : null}
            {isPaidChannel && !effectiveExpired ? (
              <SeekerPill label={copy.paidChannel.paidUntilBadge(dayMonth)} />
            ) : isPublicChannel ? (
              <SpaceStatusPill icon="globe" label={copy.kinds.publicChannel} />
            ) : null}
            <NothingLeavesInfoButton active={item.metadata.nothingLeaves} scopeId={item.conversationId} />
          </>
        }
      />

      <Screen scroll>
        {isPublicChannel ? (
          <View
            style={[
              styles.disclosureBanner,
              {
                backgroundColor: palette.mood.caution.tint,
                borderColor: alpha(palette.mood.caution.text, 0.28),
              },
            ]}
          >
            <Icon color={palette.mood.caution.text} filled name="globe" size={18} />
            <Txt color={palette.mood.caution.text} style={styles.flex} variant="subhead" weight={600}>
              {copy.disclosures.openChannelPublic}
            </Txt>
          </View>
        ) : null}

        {isCreator && isPaidChannel ? (
          <Card style={styles.previewToggleCard}>
            <Txt tone="secondary" variant="caption" weight={600}>
              {copy.paidChannel.creatorPreviewLabel}
            </Txt>
            <Segmented
              items={[
                { id: 'active' as const, label: copy.paidChannel.creatorPreviewActive },
                { id: 'expired' as const, label: copy.paidChannel.creatorPreviewExpired },
              ]}
              onSelect={setCreatorPreviewMode}
              selected={creatorPreviewMode}
            />
          </Card>
        ) : null}

        {entries.map((entry) => (
          <ChannelPostCard
            copy={copy}
            entry={entry}
            isPublicChannel={isPublicChannel}
            key={entry.id}
            lang={lang}
            nothingLeaves={item.metadata.nothingLeaves}
            onOpenComments={() => setOpenCommentsEntryId(entry.id)}
            onOpenTicker={
              openAsset
                ? (ticker) =>
                    openAsset(
                      ticker === 'NVDAx'
                        ? { kind: 'stock', mint: NVDAX_MAINNET_MINT, name: 'NVIDIA xStock', symbol: 'NVDAx' }
                        : { kind: 'token', mint: SKR_MAINNET_MINT, name: 'Seeker', symbol: 'SKR' },
                      'chats',
                    )
                : undefined
            }
          />
        ))}

        {isPaidChannel && !effectiveExpired && priceSummary ? (
          <Card style={styles.renewCard}>
            <Txt style={styles.flex} tabular variant="subhead" weight={600}>
              {copy.paidChannel.renewBanner(dayMonth, priceSummary)}
            </Txt>
            <Button disabled={!payee} kind="money" onPress={onRenew} size="small">
              {copy.paidChannel.renewButton}
            </Button>
          </Card>
        ) : null}

        {isPaidChannel && effectiveExpired ? (
          <Card style={styles.expiredCard}>
            <View style={styles.expiredHead}>
              <Icon color={palette.mood.caution.text} name="clock" size={18} />
              <Txt variant="bodyStrong">{copy.paidChannel.expiredTitle(dayMonth)}</Txt>
            </View>
            <Txt tone="secondary" variant="subhead">
              {copy.paidChannel.expiredBody}
            </Txt>
            {!isCreator && !payee ? (
              <Txt tone="secondary" variant="footnote">
                {copy.paidChannel.noPayee}
              </Txt>
            ) : null}
            {!isCreator ? (
              <Button disabled={!payee} kind="money" onPress={onRenew}>
                {copy.paidChannel.renewButton}
              </Button>
            ) : null}
          </Card>
        ) : null}

        {canPost ? (
          <Card style={styles.composerCard}>
            <TextInput
              accessibilityLabel={copy.paidChannel.authorPostPlaceholder}
              multiline
              onChangeText={setPostDraft}
              placeholder={copy.paidChannel.authorPostPlaceholder}
              placeholderTextColor={palette.text3}
              selectionColor={palette.accent}
              style={[
                styles.postInput,
                textStyle('body', 400),
                { backgroundColor: palette.sunken, borderColor: palette.border, color: palette.text },
              ]}
              value={postDraft}
            />
            {postFailed ? (
              <Txt color={palette.danger} variant="footnote">
                {chatsCopy.notSent}
              </Txt>
            ) : null}
            <Button disabled={!postDraft.trim()} icon="paper-plane-tilt" onPress={() => void handlePublishPost()}>
              {copy.paidChannel.publishPost}
            </Button>
          </Card>
        ) : null}
      </Screen>

      <ChannelCommentsSheet
        authorName={selfName}
        entryId={openCommentsEntryId}
        nothingLeaves={item.metadata.nothingLeaves}
        onClose={() => setOpenCommentsEntryId(null)}
      />
    </View>
  )
}

function ChannelPostCard({
  copy,
  entry,
  isPublicChannel,
  lang,
  nothingLeaves,
  onOpenComments,
  onOpenTicker,
}: {
  copy: (typeof SPACES_COPY)['en']
  entry: SpaceFeedEntry
  isPublicChannel: boolean
  lang: string
  nothingLeaves: boolean
  onOpenComments: () => void
  /** Undefined while Market is switched off: the tickers stay plain labels. */
  onOpenTicker: ((ticker: 'SKR' | 'NVDAx') => void) | undefined
}) {
  const palette = usePalette()
  const comments = useEntryComments(entry.id)
  const mentionsNvdax = entry.mentionedTickers?.includes('NVDAx') ?? false

  const date = new Date(entry.sentAtMs)
  const clock = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  const translation = sampleTranslation(entry.id, entry.sourceLanguage, lang)

  return (
    <Card style={styles.postCard}>
      <View style={styles.metaRow}>
        <Icon color={palette.text3} name={isPublicChannel ? 'globe' : 'lock'} size={13} />
        <Txt style={styles.flex} tabular tone="tertiary" variant="caption">
          {`${copy.groupChat.today} · ${clock} · ${isPublicChannel ? copy.kinds.publicChannel : copy.list.encryptedShort}${translation ? ` · ${copy.groupChat.translated}` : ''}`}
        </Txt>
        {entry.isSample ? <SamplePill /> : null}
      </View>

      <MessageTxt selectable={!nothingLeaves}>{translation ?? entry.text}</MessageTxt>

      {mentionsNvdax ? (
        <Well style={styles.stockClaimBox}>
          <Icon color={palette.text2} name="info" size={15} />
          <Txt style={styles.flex} tone="secondary" variant="caption">
            {copy.paidChannel.tokenizedStockClaim}
          </Txt>
        </Well>
      ) : null}

      <View style={styles.postActionsRow}>
        <View style={styles.tickersRow}>
          {(entry.mentionedTickers ?? []).map((ticker) => (
            <Pressable
              accessibilityRole={onOpenTicker ? 'button' : undefined}
              disabled={!onOpenTicker}
              key={ticker}
              onPress={() => onOpenTicker?.(ticker)}
              style={[styles.tickerChip, { backgroundColor: palette.sunken, borderColor: palette.border }]}
            >
              <Txt variant="caption" weight={700}>
                {ticker}
              </Txt>
            </Pressable>
          ))}
        </View>

        <Pressable
          accessibilityRole="button"
          hitSlop={6}
          onPress={onOpenComments}
          style={[styles.commentsChip, { backgroundColor: palette.accentTint }]}
        >
          <Icon color={palette.accentText} name="chat-text" size={14} />
          <Txt color={palette.accentText} tabular variant="caption" weight={700}>
            {copy.paidChannel.commentsCount(comments.length)}
          </Txt>
        </Pressable>
      </View>
    </Card>
  )
}

function ChannelCommentsSheet({
  authorName,
  entryId,
  nothingLeaves,
  onClose,
}: {
  authorName: string
  entryId: string | null
  nothingLeaves: boolean
  onClose: () => void
}) {
  const copy = useCopy(SPACES_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const comments = useEntryComments(entryId ?? '')
  const [reply, setReply] = useState('')

  function submit() {
    if (!entryId || !reply.trim()) return
    addEntryComment(entryId, authorName, reply)
    setReply('')
  }

  return (
    <Sheet onClose={onClose} open={entryId !== null} title={copy.paidChannel.commentsTitle}>
      <View style={styles.commentsSheetBody}>
        {comments.length === 0 ? (
          <Txt tone="secondary" variant="subhead">
            {copy.paidChannel.noCommentsYet}
          </Txt>
        ) : (
          comments.map((comment) => (
            <Well key={comment.id} style={styles.commentItem}>
              <View style={styles.metaRow}>
                <Txt color={palette.accentText} variant="caption" weight={700}>
                  {comment.authorName}
                </Txt>
                {comment.isSample ? <SamplePill /> : null}
              </View>
              <MessageTxt selectable={!nothingLeaves}>
                {(comment.sourceLanguage ? sampleTranslation(comment.id, comment.sourceLanguage, lang) : null) ??
                  comment.text}
              </MessageTxt>
            </Well>
          ))
        )}

        <View style={styles.commentInputRow}>
          <TextInput
            accessibilityLabel={copy.paidChannel.commentPlaceholder}
            onChangeText={setReply}
            onSubmitEditing={submit}
            placeholder={copy.paidChannel.commentPlaceholder}
            placeholderTextColor={palette.text3}
            returnKeyType="send"
            selectionColor={palette.accent}
            style={[
              styles.commentInput,
              textStyle('subhead', 400),
              { backgroundColor: palette.sunken, borderColor: palette.border, color: palette.text },
            ]}
            value={reply}
          />
          <IconButton
            accessibilityLabel={copy.paidChannel.postComment}
            disabled={!reply.trim()}
            icon="arrow-up"
            onPress={submit}
            tinted
          />
        </View>
      </View>
    </Sheet>
  )
}

/** "Name · .skr" or "Name · @handle", only from what is known about the creator. */
function creatorLine(item: CommunitySpaceItem): string | null {
  const name = item.creatorDisplayName
  const tag = item.creatorSkr ?? (item.creatorHandle ? `@${item.creatorHandle}` : null)
  if (name && tag) return `${name} · ${tag}`
  return name ?? tag
}

const styles = StyleSheet.create({
  assetBadge: {
    alignItems: 'center',
    borderRadius: 16,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  card: { gap: space[3] },
  commentInput: {
    borderRadius: radius.pill,
    borderWidth: 1,
    flex: 1,
    minHeight: 44,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  commentInputRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  commentItem: { gap: 4 },
  commentsChip: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: 5,
    minHeight: 34,
    paddingHorizontal: space[3],
    paddingVertical: 6,
  },
  commentsSheetBody: { gap: space[3] },
  composerCard: { gap: space[2] },
  disclosureBanner: {
    alignItems: 'center',
    borderRadius: radius.card,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    padding: space[3],
  },
  expiredCard: { gap: space[2] },
  expiredHead: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  flex: { flex: 1 },
  headRow: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  headText: { flex: 1, gap: 2 },
  iconBox: {
    alignItems: 'center',
    borderRadius: radius.card,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  metaRow: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  optionList: { gap: space[2] },
  optionRow: {
    alignItems: 'center',
    borderRadius: radius.card,
    borderWidth: 1.5,
    flexDirection: 'row',
    gap: space[3],
    minHeight: 56,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  postActionsRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[2],
    justifyContent: 'space-between',
  },
  postCard: { gap: space[3] },
  postInput: {
    borderRadius: radius.card,
    borderWidth: 1,
    minHeight: 72,
    padding: space[3],
    textAlignVertical: 'top',
  },
  previewToggleCard: { gap: space[2] },
  renewCard: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[3],
    justifyContent: 'space-between',
  },
  root: { flex: 1 },
  selectorSection: { gap: space[2] },
  stockClaimBox: { alignItems: 'flex-start', flexDirection: 'row', gap: space[2] },
  tickerChip: {
    borderRadius: radius.pill,
    borderWidth: 1,
    minHeight: 32,
    justifyContent: 'center',
    paddingHorizontal: space[3],
    paddingVertical: 4,
  },
  tickersRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  trustList: { gap: space[2] },
  trustRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
})
