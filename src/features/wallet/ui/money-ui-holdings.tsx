import { Pressable, StyleSheet, View } from 'react-native'

import { openExternal } from '@/core/open-external'
import type { Attribution } from '@/features/market/data-access/market-edge'
import { MarketUiLogo } from '@/features/market/ui/market-ui-parts'
import { useOpenAsset } from '@/features/market/use-open-asset'
import { formatClock } from '@/features/market/util/format'
import { useSwapToken } from '@/features/swap/data-access/use-swap-token'
import type { HoldingPrice, TokenEstimate } from '@/features/wallet/data-access/use-token-estimate'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import type { TokenHolding } from '@/features/wallet/util/wallet-tokens'
import { listedHoldings, shownAmount } from '@/features/wallet/util/holdings'
import { approxFiat } from '@/i18n/currency'
import { formatWords } from '@/i18n/format'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Txt } from '@/ui/text'

// The tokens beside SOL in "My money": USDC, SKR, a bought stock. They show with the
// rest of the card when its Veil clears, one row each with the amount and «≈», the largest first;
// a tap opens the token's Living Card, where its risk signals stand. "As of" and the data
// sources stand once, under the whole card. A token Edge does not price is never named here: anyone
// can send one, often with a link for a name, so it is only counted in one quiet line.

export function MoneyUiHoldings({
  holdings,
  prices,
}: {
  holdings: readonly TokenHolding[]
  prices: readonly HoldingPrice[]
}) {
  const copy = useCopy(MONEY_COPY)
  const { listed, unpriced } = listedHoldings(holdings, prices)
  if (listed.length === 0 && unpriced === 0) return null
  return (
    <View style={styles.list}>
      {listed.map(({ estimate, holding }) => (
        <HoldingRow estimate={estimate} holding={holding} key={holding.mint} />
      ))}
      {unpriced > 0 ? (
        <View style={styles.more}>
          <Txt tone="tertiary" variant="footnote">
            {copy.unpricedMore(unpriced)}
          </Txt>
          <InfoButton body={copy.unpricedInfo} size={16} title={copy.unpricedMore(unpriced)} />
        </View>
      ) : null}
    </View>
  )
}

function HoldingRow({ estimate, holding }: { estimate: TokenEstimate | null; holding: TokenHolding }) {
  // With Market off the row is a plain line: the asset page does not open.
  const openAsset = useOpenAsset()
  const lang = useUiLanguage()
  const palette = usePalette()
  const token = useSwapToken(holding.mint).data ?? null
  const symbol = token?.symbol ?? '…'
  const amount = shownAmount(holding.units, holding.decimals, lang)
  const fiat = estimate ? approxFiat(estimate.value, estimate.currency, lang) : null

  function open() {
    const params: Record<string, string> = { id: holding.mint, kind: 'token', mint: holding.mint, symbol }
    if (token?.name) params.name = token.name
    if (token?.image) params.image = token.image
    openAsset?.(params)
  }

  return (
    <Pressable
      accessibilityLabel={[symbol, amount, fiat].filter(Boolean).join(', ')}
      accessibilityRole={openAsset ? 'button' : undefined}
      disabled={!openAsset}
      onPress={open}
      style={({ pressed }) => [styles.row, pressed ? { backgroundColor: palette.sunken } : null]}
    >
      <MarketUiLogo image={token?.image ?? null} seed={holding.mint} size={32} symbol={symbol} />
      <Txt numberOfLines={1} style={styles.flex} variant="bodyStrong">
        {symbol}
      </Txt>
      <View style={styles.amounts}>
        <Txt tabular variant="bodyStrong">
          {amount}
        </Txt>
        {fiat ? (
          <Txt tabular tone="secondary" variant="footnote">
            {fiat}
          </Txt>
        ) : null}
      </View>
    </Pressable>
  )
}

/** "As of" and the sources of every estimate in the card, once, the oldest time of them all. */
export function MoneyUiSources({ estimates }: { estimates: readonly (TokenEstimate | null)[] }) {
  const lang = useUiLanguage()
  const shown = estimates.filter((estimate): estimate is TokenEstimate => estimate !== null)
  if (shown.length === 0) return null
  const asOf = shown.reduce((oldest, estimate) => (estimate.asOf < oldest ? estimate.asOf : oldest), shown[0].asOf)
  const lines: Attribution[] = shown
    .flatMap((estimate) => estimate.attribution)
    .filter((line, index, all) => all.findIndex((other) => other.url === line.url) === index)
  const word = lang === 'uk' ? 'станом на' : lang === 'en' ? 'as of' : formatWords(lang).asOf
  return (
    <View style={styles.sources}>
      <Txt tone="tertiary" variant="footnote">
        {`${word.charAt(0).toUpperCase()}${word.slice(1)} ${formatClock(asOf)}`}
      </Txt>
      {lines.map((line) => (
        <Pressable accessibilityRole="link" hitSlop={6} key={line.url} onPress={() => void openExternal(line.url)}>
          <Txt style={styles.link} tone="tertiary" variant="footnote">
            {line.text}
          </Txt>
        </Pressable>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  amounts: { alignItems: 'flex-end', gap: 2 },
  flex: { flex: 1 },
  link: { textDecorationLine: 'underline' },
  list: { gap: space[1] },
  more: { alignItems: 'center', flexDirection: 'row', gap: space[1], paddingVertical: space[1] },
  row: {
    alignItems: 'center',
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: space[3],
    marginHorizontal: -space[2],
    paddingHorizontal: space[2],
    paddingVertical: space[2],
  },
  sources: { gap: 2 },
})
