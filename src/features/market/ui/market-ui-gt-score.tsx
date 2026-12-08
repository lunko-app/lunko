import { StyleSheet, View } from 'react-native'

import type { GtScoreParts } from '@/features/market/data-access/token-card'
import { MARKET_COPY } from '@/features/market/market-copy'
import { formatScore } from '@/features/market/util/format'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Well } from '@/ui/surface'
import { Txt } from '@/ui/text'

// GT Score by parts in a Living Card's "Details" (P-17). Each part is the provider's own 0–100
// figure; a part it does not give reads "No data", never zero. A part is not a risk signal, so
// every bar has the same colour and borrows no risk colour.

const ORDER = ['pool', 'transaction', 'holders', 'info'] as const

export function MarketUiGtScore({ parts }: { parts: GtScoreParts }) {
  const copy = useCopy(MARKET_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const words = copy.gtScoreParts
  const label: Record<(typeof ORDER)[number], string> = {
    holders: words.holders,
    info: words.tokenInfo,
    pool: words.pool,
    transaction: words.transaction,
  }

  return (
    <Well style={styles.section}>
      <View style={styles.head}>
        <Txt accessibilityRole="header" style={styles.flex} variant="callout">
          {words.title}
        </Txt>
        <InfoButton body={words.info} size={18} title={words.title} />
      </View>
      {ORDER.map((key) => {
        const value = parts[key]
        const shown = formatScore(value, lang)
        return (
          <View accessibilityLabel={`${label[key]}: ${shown}`} accessible key={key} style={styles.bar}>
            <View style={styles.barHead}>
              <Txt numberOfLines={1} style={styles.flex} tone="secondary" variant="footnote">
                {label[key]}
              </Txt>
              <Txt tabular tone={value === null ? 'tertiary' : 'primary'} variant="footnote" weight={700}>
                {shown}
              </Txt>
            </View>
            <View style={[styles.track, { backgroundColor: palette.dark ? palette.raised : palette.surface }]}>
              <View
                style={[
                  styles.fill,
                  { backgroundColor: palette.accent, width: `${Math.min(100, Math.max(0, value ?? 0))}%` },
                ]}
              />
            </View>
          </View>
        )
      })}
    </Well>
  )
}

const styles = StyleSheet.create({
  bar: { gap: space[1] },
  barHead: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  fill: { borderRadius: radius.pill, height: 8 },
  flex: { flex: 1 },
  head: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  section: { gap: space[2] + 2, padding: space[4] },
  track: { borderRadius: radius.pill, height: 8, overflow: 'hidden' },
})
