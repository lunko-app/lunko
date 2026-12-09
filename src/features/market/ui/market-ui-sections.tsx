import { Pressable, StyleSheet, View } from 'react-native'

import { MARKET_SECTIONS, type MarketSection } from '@/features/market/data-access/market-screen'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { useCopy } from '@/i18n/language'
import { Icon, type IconName } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { panelStyle } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The four doors into the Market (P-15): crypto, memes, real-world assets and tokenized stocks.

export const SECTION_ICON: Record<MarketSection, IconName> = {
  crypto: 'coins',
  memes: 'smiley-wink',
  rwa: 'bank',
  stocks: 'chart-line-up',
}

export function MarketUiSections({ onOpen }: { onOpen: (section: MarketSection) => void }) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const palette = usePalette()
  return (
    <View style={styles.grid}>
      {MARKET_SECTIONS.map((section) => {
        const { hint, title } = copy.sections[section]
        return (
          <Pressable
            accessibilityLabel={`${title}. ${hint}`}
            accessibilityRole="button"
            key={section}
            onPress={() => onOpen(section)}
            style={({ pressed }) => [panelStyle(palette, 1), styles.tile, pressed ? styles.pressed : null]}
          >
            <View style={[styles.badge, { backgroundColor: palette.sunken }]}>
              <Icon color={palette.text} name={SECTION_ICON[section]} size={20} />
            </View>
            <View style={styles.words}>
              <Txt numberOfLines={1} variant="bodyStrong">
                {title}
              </Txt>
              {/* Two lines: "Moedas meme da Solana" or "Solana’daki meme coinler" do not fit half a phone (G-12). */}
              <Txt numberOfLines={2} tone="secondary" variant="footnote">
                {hint}
              </Txt>
            </View>
          </Pressable>
        )
      })}
    </View>
  )
}

const styles = StyleSheet.create({
  badge: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  grid: { columnGap: space[3], flexDirection: 'row', flexWrap: 'wrap', rowGap: space[3] },
  pressed: { opacity: 0.86 },
  tile: {
    borderRadius: radius.card,
    flexBasis: '45%',
    flexGrow: 1,
    gap: space[3],
    padding: space[4],
  },
  words: { gap: 2 },
})
