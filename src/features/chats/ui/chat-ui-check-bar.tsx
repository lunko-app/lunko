import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { CHECK_EXAMPLES, type ParsedCheckCommand, presetMatches } from '@/features/chats/util/check-command'
import { type MarketKind, useMarketSearch } from '@/features/market/data-access/market-screen'
import { useUsdRate } from '@/features/market/data-access/use-usd-rate'
import { moneyRowSource } from '@/features/chats/util/money-row-source'
import { MARKET_COPY } from '@/features/market/market-copy'
import { MarketUiLogo, MarketUiSource } from '@/features/market/ui/market-ui-parts'
import { formatCardPrice } from '@/features/market/util/card-currency'
import { useCurrency } from '@/i18n/currency-store'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { LunkoMark } from '@/ui/mark'
import { panelStyle } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Quiet hint bar above the chat composer when typing "Lunko, check …" / "Lunko, перевір …" / "@lunko …".
// Recognition happens strictly on the phone; only the extracted token query or mint
// asks Lunko Edge `/market/search`. Selecting a token sends `lunko://asset/solana/<mint>`.

interface CheckCandidate {
  mint: string
  symbol: string
  name: string
  image: string | null
  priceUsd: number | null
  kind: MarketKind
}

const SEARCH_DEBOUNCE_MS = 220

export function ChatUiCheckBar({
  command,
  onDismiss,
  onPickExample,
  onSelectMint,
}: {
  command: ParsedCheckCommand
  onDismiss: () => void
  onPickExample: (symbol: string) => void
  onSelectMint: (mint: string) => void
}) {
  const copy = useCopy(CHATS_COPY)
  const marketCopy = useCopy(MARKET_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const currency = useCurrency()
  const rate = useUsdRate(currency)

  const trimmed = command.query.trim()
  const [settled, setSettled] = useState(trimmed)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(trimmed), trimmed.length >= 32 ? 0 : SEARCH_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [trimmed])

  const search = useMarketSearch(settled)
  const presets = presetMatches(trimmed)

  const candidates: CheckCandidate[] = []
  const seen = new Set<string>()

  // Merge live Edge search results with verified presets (`SKR`, `NVDAx`, `SOL`), keeping live prices & logos.
  const searchByMint = new Map(
    (search.data?.data ?? [])
      .filter((item): item is typeof item & { mint: string } => Boolean(item.mint))
      .map((item) => [item.mint, item]),
  )

  if (trimmed.length > 0) {
    for (const preset of presets) {
      if (seen.has(preset.mint)) continue
      seen.add(preset.mint)
      const live = searchByMint.get(preset.mint)
      candidates.push({
        image: live?.image ?? preset.image,
        kind: live?.kind ?? preset.kind,
        mint: preset.mint,
        name: live?.name || preset.name,
        priceUsd: live?.price ?? null,
        symbol: preset.symbol,
      })
    }

    for (const item of search.data?.data ?? []) {
      if (!item.mint || seen.has(item.mint)) continue
      seen.add(item.mint)
      candidates.push({
        image: item.image,
        kind: item.kind,
        mint: item.mint,
        name: item.name,
        priceUsd: item.price,
        symbol:
          item.stock?.provider === 'xstocks' && !item.symbol.toLowerCase().endsWith('x')
            ? `${item.stock.ticker}x`
            : (item.stock?.ticker ?? item.symbol),
      })
      if (candidates.length >= 3) break
    }

    // If the person pasted a valid Solana mint directly and search finished with no CoinGecko metadata, allow opening its card without exposing raw base58 text.
    if (command.mint && !seen.has(command.mint) && !search.isPending && settled === trimmed) {
      candidates.unshift({
        image: null,
        kind: 'token',
        mint: command.mint,
        // Never named after the network: a token without a name, as on its Living Card.
        name: marketCopy.unnamedToken,
        priceUsd: null,
        symbol: '',
      })
    }
  }

  const shown = candidates.slice(0, 3)
  // The prices in the list say where they come from and when, like every price card.
  const source = moneyRowSource({
    currency,
    priced: shown.some((item) => item.priceUsd !== null),
    rate,
    search: search.data,
  })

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
          {copy.check.title}
        </Txt>
        <Pressable accessibilityRole="button" hitSlop={8} onPress={onDismiss}>
          <Txt tone="secondary" variant="caption">
            {copy.check.asText}
          </Txt>
        </Pressable>
      </View>

      {trimmed.length === 0 ? (
        <View style={styles.emptyRow}>
          <Txt style={styles.flex} tone="secondary" variant="footnote">
            {copy.check.hint}
          </Txt>
          <View style={styles.examples}>
            {CHECK_EXAMPLES.map((symbol) => (
              <Pressable
                accessibilityRole="button"
                hitSlop={4}
                key={symbol}
                onPress={() => onPickExample(symbol)}
                style={({ pressed }) => [
                  styles.examplePill,
                  {
                    backgroundColor: palette.surface,
                    borderColor: palette.border,
                    opacity: pressed ? 0.72 : 1,
                  },
                ]}
              >
                <Txt variant="caption" weight={700}>
                  {symbol}
                </Txt>
              </Pressable>
            ))}
          </View>
        </View>
      ) : shown.length > 0 ? (
        <View style={styles.list}>
          {shown.map((item, index) => {
            const primary = index === 0
            const priceLine = item.priceUsd !== null ? `${formatCardPrice(item.priceUsd, currency, rate, lang)} · ` : ''
            const kindLabel = item.kind === 'stock' ? copy.check.tokenizedStock : 'Solana'
            return (
              <Pressable
                accessibilityLabel={[item.name, item.symbol, copy.check.sendCard].filter(Boolean).join(', ')}
                accessibilityRole="button"
                key={item.mint}
                onPress={() => onSelectMint(item.mint)}
                style={({ pressed }) => [
                  styles.matchRow,
                  {
                    backgroundColor: palette.surface,
                    borderColor: primary ? palette.accent : palette.border,
                    opacity: pressed ? 0.8 : 1,
                  },
                ]}
              >
                <MarketUiLogo image={item.image} seed={item.mint} size={30} symbol={item.symbol || item.name} />
                <View style={styles.flex}>
                  <Txt numberOfLines={1} variant="subhead" weight={700}>
                    {item.name}
                    {item.symbol && item.symbol.toLowerCase() !== item.name.toLowerCase() ? (
                      <Txt tone="secondary" variant="footnote">{` · ${item.symbol}`}</Txt>
                    ) : null}
                  </Txt>
                  <Txt numberOfLines={1} tabular tone="secondary" variant="caption">
                    {`${priceLine}${kindLabel}`}
                  </Txt>
                </View>
                <View
                  style={[
                    styles.actionPill,
                    primary ? { backgroundColor: palette.send } : { backgroundColor: palette.sunken },
                  ]}
                >
                  <Txt color={primary ? palette.onSend : palette.text2} variant="caption" weight={700}>
                    {copy.check.sendCard}
                  </Txt>
                  {primary ? <Icon color={palette.onSend} name="arrow-up-right" size={12} /> : null}
                </View>
              </Pressable>
            )
          })}
          {source ? <MarketUiSource asOf={source.asOf} attribution={source.attribution} stale={source.stale} /> : null}
        </View>
      ) : (
        <Txt tone="secondary" variant="footnote">
          {search.isPending || settled !== trimmed ? copy.check.searching : copy.check.noMatch}
        </Txt>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  actionPill: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: 3,
    paddingHorizontal: space[2] + 2,
    paddingVertical: 4,
  },
  emptyRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  examplePill: {
    borderRadius: radius.pill,
    borderWidth: 1,
    paddingHorizontal: space[2] + 2,
    paddingVertical: 3,
  },
  examples: { flexDirection: 'row', gap: space[1] },
  flex: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  list: { gap: space[1] + 2 },
  matchRow: {
    alignItems: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[3],
    paddingVertical: space[2],
  },
  wrap: {
    borderRadius: radius.card,
    gap: space[2],
    marginHorizontal: space[3],
    padding: space[3],
  },
})
