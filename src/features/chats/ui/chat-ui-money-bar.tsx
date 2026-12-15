import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { $chatList, $contacts } from '@/features/chats/data-access/chat-directory'
import { commandAmountFor, formatCommandAmount, type ParsedMoneyCommand } from '@/features/chats/util/money-command'
import { moneyRowSource } from '@/features/chats/util/money-row-source'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { type MarketKind, useMarketSearch } from '@/features/market/data-access/market-screen'
import { useUsdRate } from '@/features/market/data-access/use-usd-rate'
import { MARKET_COPY } from '@/features/market/market-copy'
import { MarketUiLogo, MarketUiSource } from '@/features/market/ui/market-ui-parts'
import { formatCardPrice } from '@/features/market/util/card-currency'
import { setFeature, useFeatures } from '@/features/my-lunko/data-access/features-store'
import { swapVisible } from '@/features/my-lunko/util/features'
import { mintOf, PAY_DECIMALS } from '@/features/pay/util/pay-assets'
import type { PayCluster, PayCurrency } from '@/features/pay/util/pay-request'
import { targetToPayInput } from '@/features/swap/util/swap-share'
import { SOL_MINT, startingMints, USDC_MINT } from '@/features/swap/util/swap-sides'
import { approxFiat } from '@/i18n/currency'
import { useCurrency } from '@/i18n/currency-store'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { KIT_COPY } from '@/ui/kit-copy'
import { radius, space, usePalette } from '@/ui/look'
import { LunkoMark } from '@/ui/mark'
import { panelStyle } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Above-keyboard money command bar in the chat composer:
// - Pure local recognition (`parseMoneyCommand`) triggers this chip only on the person's own draft.
// - Tapping the chip opens the pre-filled Swap (`buy` / `sell`) or Transfer (`send`) review card;
//   nothing executes without reviewing price & fees and signing in the wallet.
// - When Swap or Money is switched off in My LUNKO, zero network calls are made and the bar
//   offers a 1-tap "Switch on" action.
// - An amount that reads two ways in the person's language is not filled in: the bar says so, and the
//   card opens empty for the person to type it in.

export interface SwapCommandOpenParams {
  readonly side: 'buy' | 'sell'
  readonly mint: string
  readonly kind: MarketKind
  readonly symbol: string
  readonly amount?: string
  readonly targetAmount?: string
}

interface ResolvedTradeAsset {
  readonly mint: string
  readonly symbol: string
  readonly name: string
  readonly kind: MarketKind
  readonly image: string | null
  readonly priceUsd: number | null
}

const SEARCH_DEBOUNCE_MS = 200

export function ChatUiMoneyBar({
  command,
  currentChatCanSendHere,
  currentPeerHandle,
  onDismiss,
  onOpenSendHere,
  onOpenSendToContact,
  onOpenSwap,
  onPickRecipient,
}: {
  command: ParsedMoneyCommand
  currentChatCanSendHere: boolean
  currentPeerHandle?: string
  onDismiss: () => void
  onOpenSendHere?: (preferredMint: string | null, amount: string) => void
  onOpenSendToContact: (peerInboxId: string, preferredMint: string | null, amount: string) => void
  onOpenSwap: (params: SwapCommandOpenParams) => void
  onPickRecipient?: (handle: string) => void
}) {
  const copy = useCopy(CHATS_COPY)
  const kitCopy = useCopy(KIT_COPY)
  const marketCopy = useCopy(MARKET_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const features = useFeatures()
  const currency = useCurrency()
  const { cluster } = useAppCluster()
  const contacts = useStore($contacts)
  const chatList = useStore($chatList)

  const isTrade = command.kind === 'buy' || command.kind === 'sell'
  const featureOn = isTrade ? swapVisible(features) : features.money

  // Query Edge for live token price / ticker search ONLY when the required feature is enabled.
  const rawQuery = featureOn && isTrade ? command.assetQuery.trim() : ''
  const [settled, setSettled] = useState(rawQuery)
  useEffect(() => {
    const timer = setTimeout(
      () => setSettled(rawQuery),
      command.preset || rawQuery.length >= 32 ? 0 : SEARCH_DEBOUNCE_MS,
    )
    return () => clearTimeout(timer)
  }, [command.preset, rawQuery])

  const search = useMarketSearch(featureOn && isTrade ? settled : '')
  const rate = useUsdRate(currency, featureOn)

  function handleTurnOn() {
    if (isTrade) {
      if (!features.money) setFeature('money', true)
      setFeature('swap', true)
    } else {
      setFeature('money', true)
    }
  }

  let resolvedTrade: ResolvedTradeAsset | null = null
  if (featureOn && isTrade) {
    const results = (search.data?.data ?? []).filter((item): item is typeof item & { mint: string } =>
      Boolean(item.mint),
    )
    if (command.preset) {
      const live = results.find((item) => item.mint === command.preset?.mint)
      resolvedTrade = {
        image: live?.image ?? command.preset.image,
        kind: live?.kind ?? command.preset.kind,
        mint: command.preset.mint,
        name: live?.name || command.preset.name,
        priceUsd: live?.price ?? (command.preset.mint === USDC_MINT ? 1 : null),
        symbol: command.preset.symbol,
      }
    } else {
      const exact =
        (command.mint ? results.find((item) => item.mint === command.mint) : undefined) ??
        results.find((item) => item.symbol.toLowerCase() === command.assetQuery.toLowerCase()) ??
        results[0]
      if (exact) {
        resolvedTrade = {
          image: exact.image,
          kind: exact.kind,
          mint: exact.mint,
          name: exact.name,
          priceUsd: exact.price,
          symbol:
            exact.stock?.provider === 'xstocks' && !exact.symbol.toLowerCase().endsWith('x')
              ? `${exact.stock.ticker}x`
              : (exact.stock?.ticker ?? exact.symbol),
        }
      } else if (command.mint && !search.isPending && settled === rawQuery) {
        // Direct base58 mint pasted with no CoinGecko entry: never display raw base58 text on screen, and never
        // name the unknown token after the network: it is a token without a name, as on its Living Card.
        resolvedTrade = {
          image: null,
          kind: 'token',
          mint: command.mint,
          name: marketCopy.unnamedToken,
          priceUsd: null,
          symbol: '',
        }
      }
    }
  }

  const formattedAmount = command.amount ? formatCommandAmount(command.amount, lang) : null

  function renderBody() {
    if (!featureOn) {
      return (
        <View style={styles.turnOnRow}>
          <Icon color={palette.text2} name={isTrade ? 'arrows-down-up' : 'wallet'} size={18} />
          <Txt style={styles.flex} tone="secondary" variant="footnote">
            {isTrade ? copy.moneyCommand.turnOnSwap : copy.moneyCommand.turnOnMoney}
          </Txt>
          <Button kind="ghost" onPress={handleTurnOn} size="small">
            {copy.enable}
          </Button>
        </View>
      )
    }

    if (isTrade) {
      if (!resolvedTrade) {
        return (
          <Txt tone="secondary" variant="footnote">
            {search.isPending || settled !== rawQuery ? copy.check.searching : copy.check.noMatch}
          </Txt>
        )
      }
      const trade = resolvedTrade
      // A token without a ticker is named once, in the line under the action, never by the network.
      const named = trade.symbol !== ''
      const assetPhrase = named
        ? formattedAmount
          ? `${formattedAmount} ${trade.symbol}`
          : trade.symbol
        : (formattedAmount ?? '')
      const actionLabel = (
        command.kind === 'buy' ? copy.moneyCommand.buyAction(assetPhrase) : copy.moneyCommand.sellAction(assetPhrase)
      ).trim()

      const qty = command.amount ? Number(command.amount) : null
      const estLocal =
        qty !== null && Number.isFinite(qty) && trade.priceUsd !== null && rate
          ? approxFiat(qty * trade.priceUsd * rate.perUsd, currency, lang)
          : null
      const unitLine = trade.priceUsd !== null ? formatCardPrice(trade.priceUsd, currency, rate, lang) : null
      const kindLabel = trade.kind === 'stock' ? copy.check.tokenizedStock : 'Solana'
      const subtitle = command.amountUnclear
        ? kitCopy.amountUnclear
        : [named ? null : trade.name, estLocal ?? unitLine, kindLabel].filter(Boolean).join(' · ')
      // A price shown here says where it comes from and when, like every price card.
      const source = moneyRowSource({
        currency,
        priced: !command.amountUnclear && (estLocal ?? unitLine) !== null,
        rate,
        search: search.data,
      })

      return (
        <View style={styles.tradeBlock}>
          <Pressable
            accessibilityLabel={[actionLabel, named ? null : trade.name, copy.moneyCommand.openCard]
              .filter(Boolean)
              .join(', ')}
            accessibilityRole="button"
            onPress={() => {
              const side = command.kind === 'buy' ? 'buy' : 'sell'
              const [fromMint] = startingMints(side, trade.mint, trade.kind)
              let prefilledPayAmount: string | undefined
              if (side === 'sell' && command.amount) {
                prefilledPayAmount = command.amount
              } else if (side === 'buy' && command.amount && fromMint === USDC_MINT && trade.priceUsd !== null) {
                prefilledPayAmount =
                  targetToPayInput({
                    fromDecimals: 6,
                    fromMint: USDC_MINT,
                    fromUsd: 1,
                    lang,
                    targetAmount: command.amount,
                    toDecimals: trade.kind === 'stock' ? 8 : trade.mint === SOL_MINT ? 9 : 6,
                    toUsd: trade.priceUsd,
                  }) ?? undefined
              }
              onOpenSwap({
                amount: prefilledPayAmount,
                kind: trade.kind,
                mint: trade.mint,
                side,
                symbol: trade.symbol,
                targetAmount: side === 'buy' ? (command.amount ?? undefined) : undefined,
              })
            }}
            style={({ pressed }) => [
              styles.matchRow,
              {
                backgroundColor: palette.surface,
                borderColor: palette.money,
                opacity: pressed ? 0.84 : 1,
              },
            ]}
          >
            <MarketUiLogo image={trade.image} seed={trade.mint} size={32} symbol={trade.symbol || trade.name} />
            <View style={styles.flex}>
              <Txt numberOfLines={1} tabular variant="subhead" weight={700}>
                {actionLabel}
              </Txt>
              {/* A reason is never cut: what went wrong and what to do stay whole, in large type too. */}
              <Txt tabular tone="secondary" variant="caption">
                {subtitle}
              </Txt>
            </View>
            <View style={[styles.moneyPill, { backgroundColor: palette.money }]}>
              <Txt color={palette.onMoney} variant="caption" weight={700}>
                {copy.moneyCommand.openCard}
              </Txt>
              <Icon color={palette.onMoney} name="arrow-up-right" size={12} />
            </View>
          </Pressable>
          {source ? <MarketUiSource asOf={source.asOf} attribution={source.attribution} stale={source.stale} /> : null}
        </View>
      )
    }

    // `command.kind === 'send'`
    const payCluster: PayCluster = cluster.id === 'solana:mainnet' ? 'mainnet-beta' : 'devnet'
    const supportedCurrencies = (['USDC', 'SOL', 'SKR'] as const).filter(
      (code) => code === 'SOL' || mintOf(payCluster, code) !== undefined,
    )
    const requestedCode = (command.preset?.symbol ?? command.assetQuery).toUpperCase() as PayCurrency
    if (!supportedCurrencies.includes(requestedCode) || (!formattedAmount && !command.amountUnclear)) {
      return (
        <Txt tone="secondary" variant="footnote">
          {copy.moneyCommand.supportedSendAssets(supportedCurrencies.join(', '))}
        </Txt>
      )
    }

    const preferredMint = requestedCode === 'SOL' ? SOL_MINT : (mintOf(payCluster, requestedCode) ?? null)
    // An amount that reads two ways, or has more places than the currency, opens the transfer card
    // empty, and the bar says why, for the person to type it in.
    const sendable = commandAmountFor(command, PAY_DECIMALS[requestedCode])
    const amountPhrase = sendable.amount
      ? `${formatCommandAmount(sendable.amount, lang)} ${requestedCode}`
      : requestedCode
    const sendAmount = sendable.amount ?? ''
    const unclearLine = sendable.unclear ? kitCopy.amountUnclear : null
    const acceptedContacts =
      chatList.status === 'ready'
        ? chatList.chats
            .map((chat) => {
              const contact = contacts[chat.peerInboxId]
              return contact?.handle ? { handle: contact.handle, inboxId: chat.peerInboxId } : null
            })
            .filter((item): item is { handle: string; inboxId: string } => item !== null)
        : []

    if (command.recipientHandle) {
      if (
        currentChatCanSendHere &&
        currentPeerHandle &&
        currentPeerHandle.toLowerCase() === command.recipientHandle &&
        onOpenSendHere
      ) {
        const label = copy.moneyCommand.sendAction(amountPhrase, `@${currentPeerHandle}`)
        return (
          <SendActionRow
            label={label}
            openLabel={copy.moneyCommand.openCard}
            onPress={() => onOpenSendHere(preferredMint, sendAmount)}
            subtitle={unclearLine ?? `@${currentPeerHandle}`}
          />
        )
      }

      const matched = acceptedContacts.find((c) => c.handle.toLowerCase() === command.recipientHandle)
      if (matched) {
        const label = copy.moneyCommand.sendAction(amountPhrase, `@${matched.handle}`)
        return (
          <SendActionRow
            label={label}
            openLabel={copy.moneyCommand.openCard}
            onPress={() => onOpenSendToContact(matched.inboxId, preferredMint, sendAmount)}
            subtitle={unclearLine ?? `@${matched.handle}`}
          />
        )
      }

      return (
        <Txt tone="secondary" variant="footnote">
          {copy.moneyCommand.unknownRecipient(command.recipientHandle)}
        </Txt>
      )
    }

    if (currentChatCanSendHere && currentPeerHandle && onOpenSendHere) {
      const label = copy.moneyCommand.sendHereAction(amountPhrase)
      return (
        <SendActionRow
          label={label}
          openLabel={copy.moneyCommand.openCard}
          onPress={() => onOpenSendHere(preferredMint, sendAmount)}
          subtitle={unclearLine ?? `@${currentPeerHandle}`}
        />
      )
    }

    return (
      <View style={styles.recipientPrompt}>
        <Txt style={styles.flex} tone="secondary" variant="footnote">
          {copy.moneyCommand.addRecipient}
        </Txt>
        {onPickRecipient && acceptedContacts.length > 0 ? (
          <View style={styles.contactPills}>
            {acceptedContacts.slice(0, 3).map((contact) => (
              <Pressable
                accessibilityRole="button"
                hitSlop={6}
                key={contact.inboxId}
                onPress={() => onPickRecipient(contact.handle)}
                style={({ pressed }) => [
                  styles.contactPill,
                  {
                    backgroundColor: palette.surface,
                    borderColor: palette.border,
                    opacity: pressed ? 0.75 : 1,
                  },
                ]}
              >
                <Txt variant="caption" weight={700}>
                  {`@${contact.handle}`}
                </Txt>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    )
  }

  return (
    <View
      style={[
        styles.wrap,
        panelStyle(palette, 2),
        { backgroundColor: palette.raised, borderColor: palette.borderStrong },
      ]}
    >
      <View style={styles.header}>
        <LunkoMark size={16} />
        <Txt numberOfLines={1} style={styles.flex} variant="caption" weight={700}>
          {copy.moneyCommand.title}
        </Txt>
        <Pressable accessibilityRole="button" hitSlop={8} onPress={onDismiss}>
          <Txt tone="secondary" variant="caption">
            {copy.check.asText}
          </Txt>
        </Pressable>
      </View>
      {renderBody()}
    </View>
  )
}

function SendActionRow({
  label,
  onPress,
  openLabel,
  subtitle,
}: {
  label: string
  onPress: () => void
  openLabel: string
  subtitle: string
}) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityLabel={`${label}, ${openLabel}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.matchRow,
        {
          backgroundColor: palette.surface,
          borderColor: palette.money,
          opacity: pressed ? 0.84 : 1,
        },
      ]}
    >
      <View style={[styles.sendBadge, { backgroundColor: palette.sunken }]}>
        <Icon color={palette.money} name="paper-plane-tilt" size={18} />
      </View>
      <View style={styles.flex}>
        <Txt numberOfLines={1} tabular variant="subhead" weight={700}>
          {label}
        </Txt>
        {/* A reason is never cut: what went wrong and what to do stay whole, in large type too. */}
        <Txt tone="secondary" variant="caption">
          {subtitle}
        </Txt>
      </View>
      <View style={[styles.moneyPill, { backgroundColor: palette.money }]}>
        <Txt color={palette.onMoney} variant="caption" weight={700}>
          {openLabel}
        </Txt>
        <Icon color={palette.onMoney} name="arrow-up-right" size={12} />
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  contactPill: {
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: space[2] + 2,
    paddingVertical: 4,
  },
  contactPills: { flexDirection: 'row', flexWrap: 'wrap', gap: space[1] },
  flex: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  matchRow: {
    alignItems: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    minHeight: 48,
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  moneyPill: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: 4,
    paddingHorizontal: space[2] + 4,
    paddingVertical: 5,
  },
  recipientPrompt: { gap: space[2] },
  sendBadge: {
    alignItems: 'center',
    borderRadius: 16,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  tradeBlock: { gap: space[1] },
  turnOnRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  wrap: {
    borderRadius: radius.card,
    gap: space[2],
    marginHorizontal: space[3],
    padding: space[3],
  },
})
