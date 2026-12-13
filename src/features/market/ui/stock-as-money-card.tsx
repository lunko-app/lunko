import { useStore } from '@nanostores/react'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { openInviteSheet } from '@/features/chats/chats-feature-invite-sheet'
import { $chatList, $contacts, MIA_CHATS } from '@/features/chats/data-access/chat-directory'
import { INVITE_COPY } from '@/features/chats/invite-copy'
import { peerView } from '@/features/chats/util/display-name'
import { useStockMintInfo } from '@/features/market/data-access/use-stock-mint-info'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { changeTone } from '@/features/market/ui/market-ui-tones'
import { formatChange } from '@/features/market/util/format'
import {
  formatStockMultiplier,
  stockMultiplierDeltaPercent,
  type StockTransferRule,
} from '@/features/market/util/stock-multiplier'
import { useFeatures } from '@/features/my-lunko/data-access/features-store'
import { swapVisible } from '@/features/my-lunko/util/features'
import { communityInBuild } from '@/features/my-lunko/util/layout'
import { saveAssetCard, type SavedAssetCardItem, useSavedVault } from '@/features/saved/data-access/saved-store'
import { SAVED_COPY } from '@/features/saved/saved-copy'
import { SaveAssetSheet } from '@/features/saved/ui/save-asset-sheet'
import { decimalMark } from '@/i18n/format'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Avatar, initials } from '@/ui/avatar'
import { Button, IconButton } from '@/ui/button'
import { Icon, type IconName } from '@/ui/icon'
import { MoneyLookScope, radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { InfoButton, Sheet } from '@/ui/sheet'
import { Card, Well } from '@/ui/surface'
import { Txt } from '@/ui/text'

// «Акція як гроші» / "Stock as money":
// One tokenized stock card with 5 actions:
// 1. Buy (`Купити`)
// 2. Sell (`Продати`)
// 3. To Savings (`У Скарбничку`, recording price + Token-2022 `scaledUiAmount` multiplier on phone)
// 4. Send in chat (`Надіслати`, checking Token-2022 transfer rules & recipient wallet verification)
// 5. Set as price (`Призначити ціною` for a paid Solana Pay closed channel)

export function StockAsMoneyCard({
  image,
  mint,
  name,
  priceUsd,
  symbol,
}: {
  image: string | null
  mint: string
  name: string
  priceUsd: number | null
  symbol: string
}) {
  const screenCopy = useCopy(MARKET_SCREEN_COPY)
  const savedCopy = useCopy(SAVED_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const inviteCopy = useCopy(INVITE_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const router = useRouter()
  const features = useFeatures()
  const savedVault = useSavedVault()
  const chatList = useStore($chatList)
  const contacts = useStore($contacts)

  const mintInfoQuery = useStockMintInfo(mint)
  const mintInfo = mintInfoQuery.data ?? null
  const effectiveMultiplier = mintInfo?.effectiveMultiplier ?? 1
  const transferRule: StockTransferRule = mintInfo?.transferRule ?? 'ready'

  const [saveMode, setSaveMode] = useState<'saved' | 'savings' | null>(null)
  const [sendOpen, setSendOpen] = useState(false)
  const [saveProblem, setSaveProblem] = useState<string | null>(null)

  const existingSaved =
    savedVault.items.find((item): item is SavedAssetCardItem => item.kind === 'asset' && item.mint === mint) ?? null

  const recordedMultiplier = existingSaved?.multiplierAtSave ?? null
  const multDelta = stockMultiplierDeltaPercent(recordedMultiplier, effectiveMultiplier)
  const canSwap = swapVisible(features)

  const personalChats =
    chatList.status === 'ready' ? chatList.chats.filter((chat) => !MIA_CHATS.has(chat.peerInboxId)) : []

  function goSwap(side: 'buy' | 'sell') {
    router.push({ params: { kind: 'stock', mint, side, symbol }, pathname: '/swap' })
  }

  function handleSetAsPrice() {
    router.push({
      params: {
        access: 'paid_solana_pay',
        assetMint: mint,
        assetSymbol: symbol,
        kind: 'channel',
      },
      pathname: '/chats/new-space',
    })
  }

  async function handleRecordBaseline() {
    setSaveProblem(null)
    try {
      await saveAssetCard({
        assetKind: 'stock',
        image,
        mint,
        multiplierAtSave: effectiveMultiplier,
        name,
        priceAtSaveUsd: priceUsd,
        symbol,
      })
    } catch {
      // Saved is closed on this phone: say so here instead of leaving the tap without an answer.
      setSaveProblem(savedCopy.failed)
    }
  }

  const ruleTone =
    transferRule === 'ready'
      ? {
          bg: palette.mood.calm.tint,
          color: palette.mood.calm.text,
          icon: 'check-circle' as const,
          text: savedCopy.stockMoney.sendRuleReady,
        }
      : transferRule === 'paused'
        ? {
            bg: palette.mood.caution.tint,
            color: palette.mood.caution.text,
            icon: 'warning' as const,
            text: savedCopy.stockMoney.sendRulePaused,
          }
        : {
            bg: palette.mood.caution.tint,
            color: palette.mood.caution.text,
            icon: 'warning-circle' as const,
            text: savedCopy.stockMoney.sendRuleRestricted,
          }

  return (
    <View style={styles.root}>
      {canSwap ? (
        <View style={styles.tradeRow}>
          <Button icon="plus" kind="money" onPress={() => goSwap('buy')} style={styles.flex}>
            {screenCopy.buy}
          </Button>
          <Button kind="secondary" onPress={() => goSwap('sell')} style={styles.flex}>
            {screenCopy.sell}
          </Button>
          <IconButton
            accessibilityLabel={existingSaved ? savedCopy.actions.saved : savedCopy.actions.saveCard}
            icon="bookmark-simple"
            onPress={() => setSaveMode('saved')}
            tinted={Boolean(existingSaved)}
          />
        </View>
      ) : null}

      <Card style={styles.moneyCard}>
        <Txt tone="secondary" variant="footnote" weight={600}>
          {savedCopy.stockMoney.sectionTitle}
        </Txt>

        <View style={styles.actionsGrid}>
          <StockActionTile
            active={Boolean(existingSaved)}
            icon="piggy-bank"
            label={existingSaved ? savedCopy.stockMoney.inSavings : savedCopy.stockMoney.toSavings}
            onPress={() => setSaveMode('savings')}
          />
          {features.money ? (
            <StockActionTile
              icon="paper-plane-tilt"
              label={savedCopy.stockMoney.sendInChat}
              onPress={() => setSendOpen(true)}
            />
          ) : null}
          {communityInBuild() ? (
            <StockActionTile icon="megaphone" label={savedCopy.stockMoney.setAsPrice} onPress={handleSetAsPrice} />
          ) : null}
        </View>

        <Well style={styles.multiplierWell}>
          <View style={styles.multRow}>
            <View style={styles.multLabelWrap}>
              <Txt tone="secondary" variant="footnote">
                {savedCopy.stockMoney.multiplierLabel}
              </Txt>
              <InfoButton
                body={savedCopy.stockMoney.multiplierInfoBody}
                size={16}
                title={savedCopy.stockMoney.multiplierInfoTitle}
              />
            </View>
            <Txt tabular variant="bodyStrong">
              {savedCopy.stockMoney.multiplierValue(formatStockMultiplier(effectiveMultiplier, decimalMark(lang)))}
            </Txt>
          </View>

          <View style={styles.multChangeRow}>
            <Txt numberOfLines={2} style={styles.multChangeLabel} tone="secondary" variant="footnote">
              {savedCopy.stockMoney.balanceChangeLabel}
            </Txt>
            {multDelta !== null ? (
              <Txt
                color={Math.abs(multDelta) < 0.0001 ? palette.text2 : changeTone(palette, multDelta).color}
                numberOfLines={1}
                tabular
                variant="footnote"
                weight={600}
              >
                {savedCopy.stockMoney.balanceChangeSince(formatChange(multDelta, lang))}
              </Txt>
            ) : (
              <Pressable
                accessibilityRole="button"
                hitSlop={6}
                onPress={() => void handleRecordBaseline()}
                style={[styles.trackBtn, { backgroundColor: palette.accentTint }]}
              >
                <Txt color={palette.accentText} numberOfLines={1} variant="caption" weight={700}>
                  {savedCopy.stockMoney.recordBaseline}
                </Txt>
              </Pressable>
            )}
          </View>

          {saveProblem ? (
            <Txt color={palette.mood.caution.text} variant="caption">
              {saveProblem}
            </Txt>
          ) : null}

          {mintInfo?.issuerReason ? (
            <Txt tone="tertiary" variant="caption">
              {mintInfo.issuerReason}
            </Txt>
          ) : null}
        </Well>
      </Card>

      <SaveAssetSheet
        assetKind="stock"
        existing={existingSaved}
        image={image}
        mint={mint}
        mode={saveMode ?? 'saved'}
        multiplierAtSave={effectiveMultiplier}
        name={name}
        onClose={() => setSaveMode(null)}
        open={saveMode !== null}
        priceUsd={priceUsd}
        symbol={symbol}
      />

      <Sheet onClose={() => setSendOpen(false)} open={sendOpen} title={savedCopy.stockMoney.sendSheetTitle(symbol)}>
        <MoneyLookScope>
          <View style={styles.sheetBody}>
            <View style={[styles.ruleBanner, { backgroundColor: ruleTone.bg }]}>
              <Icon color={ruleTone.color} filled name={ruleTone.icon} size={18} />
              <Txt color={ruleTone.color} style={styles.flex} variant="footnote" weight={600}>
                {ruleTone.text}
              </Txt>
            </View>

            <Well style={styles.well}>
              <Txt tone="secondary" variant="footnote">
                {savedCopy.stockMoney.sendRecipientRule}
              </Txt>
              <Txt tone="tertiary" variant="caption">
                {screenCopy.stockNote}
              </Txt>
            </Well>

            {personalChats.length > 0 ? (
              <View style={styles.chatPickSection}>
                <Txt tone="secondary" variant="footnote" weight={600}>
                  {savedCopy.stockMoney.sendPickChat}
                </Txt>
                <Card padded={false} style={styles.chatList}>
                  {personalChats.slice(0, 6).map((chat) => {
                    const view = peerView(chat.peerInboxId, contacts[chat.peerInboxId], chatsCopy.newContact, MIA_CHATS)
                    return (
                      <Row
                        accessibilityLabel={savedCopy.stockMoney.sendOpenChat(view.title)}
                        chevron
                        key={chat.peerInboxId}
                        leading={<Avatar label={initials(view.avatar)} seed={view.seed} size={40} />}
                        onPress={() => {
                          setSendOpen(false)
                          router.push({ params: { inbox: chat.peerInboxId }, pathname: '/chats/person' })
                        }}
                        subtitle={view.handleLine}
                        title={view.title}
                      />
                    )
                  })}
                </Card>
              </View>
            ) : (
              <View style={styles.emptyChats}>
                <Txt tone="secondary" variant="subhead">
                  {savedCopy.stockMoney.sendNoChats}
                </Txt>
                <Button
                  icon="user-plus"
                  onPress={() => {
                    setSendOpen(false)
                    openInviteSheet()
                  }}
                >
                  {inviteCopy.inviteFriend}
                </Button>
              </View>
            )}
          </View>
        </MoneyLookScope>
      </Sheet>
    </View>
  )
}

function StockActionTile({
  active = false,
  icon,
  label,
  onPress,
}: {
  active?: boolean
  icon: IconName
  label: string
  onPress: () => void
}) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.tile,
        {
          backgroundColor: active ? palette.accentTint : palette.sunken,
          opacity: pressed ? 0.8 : 1,
        },
      ]}
    >
      <Icon color={active ? palette.accentText : palette.text} filled={active} name={icon} size={20} />
      <Txt
        align="center"
        color={active ? palette.accentText : palette.text}
        numberOfLines={2}
        variant="caption"
        weight={600}
      >
        {label}
      </Txt>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  actionsGrid: { flexDirection: 'row', gap: space[2] },
  chatList: { paddingHorizontal: space[3], paddingVertical: space[1] },
  chatPickSection: { gap: space[2] },
  emptyChats: { gap: space[3] },
  flex: { flex: 1 },
  moneyCard: { gap: space[3] },
  multChangeLabel: { flexGrow: 1, flexShrink: 1, minWidth: 120 },
  multChangeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[2],
    justifyContent: 'space-between',
  },
  multLabelWrap: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
  multRow: { alignItems: 'center', flexDirection: 'row', gap: space[2], justifyContent: 'space-between' },
  multiplierWell: { gap: space[2], paddingHorizontal: space[3], paddingVertical: space[2] },
  root: { gap: space[3] },
  ruleBanner: {
    alignItems: 'center',
    borderRadius: radius.md,
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  sheetBody: { gap: space[3] },
  tile: {
    alignItems: 'center',
    borderRadius: radius.card,
    flex: 1,
    gap: space[1],
    justifyContent: 'center',
    minHeight: 68,
    paddingHorizontal: space[2],
    paddingVertical: space[2],
  },
  trackBtn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: 26,
    paddingHorizontal: space[3],
  },
  tradeRow: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  well: { gap: space[2] },
})
