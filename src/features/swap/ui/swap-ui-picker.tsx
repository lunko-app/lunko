import { useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'

import { type MarketItem, useMarketList, useMarketSearch } from '@/features/market/data-access/market-screen'
import { MarketUiLogo, MarketUiRow, MarketUiSkeleton } from '@/features/market/ui/market-ui-parts'
import { useSwapToken } from '@/features/swap/data-access/use-swap-token'
import { SWAP_COPY } from '@/features/swap/swap-copy'
import { SOL_MINT, USDC_MINT, USDT_MINT } from '@/features/swap/util/swap-sides'
import { useCopy } from '@/i18n/language'
import { IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { radius, space } from '@/ui/look'
import { Sheet, useSheetPalette } from '@/ui/sheet'
import { Txt, textStyle } from '@/ui/text'

// Choosing what to pay with or what to get: SOL and the two main dollars first, then the top coins,
// and one search over coins, Solana tokens by name or address, and tokenized stocks by ticker. Only
// assets with a mint trade.

const MAJORS = [SOL_MINT, USDC_MINT, USDT_MINT]

export function SwapUiPicker({
  current,
  onClose,
  onPick,
  open,
  title,
}: {
  current: string
  onClose: () => void
  onPick: (mint: string) => void
  open: boolean
  title: string
}) {
  const [query, setQuery] = useState('')
  const searching = query.trim().length >= 2
  const search = useMarketSearch(query)
  const top = useMarketList('crypto', 'cap', open && !searching)
  const items: MarketItem[] = (searching ? search.data?.data : top.data?.data.items) ?? []
  const loading = searching ? search.isPending : top.isPending

  function close() {
    setQuery('')
    onClose()
  }

  function pick(mint: string) {
    setQuery('')
    onPick(mint)
  }

  return (
    <Sheet onClose={close} open={open} title={title}>
      <SearchField onChange={setQuery} value={query} />
      {searching ? null : (
        <View style={styles.majors}>
          {MAJORS.filter((mint) => mint !== current).map((mint) => (
            <MajorChip key={mint} mint={mint} onPress={() => pick(mint)} />
          ))}
        </View>
      )}
      {loading && items.length === 0 ? (
        <MarketUiSkeleton rows={5} />
      ) : (
        <View>
          {items
            .filter((item) => item.mint !== null && item.mint !== current)
            .map((item) => (
              <MarketUiRow item={item} key={`${item.kind}:${item.id}`} onPress={() => pick(item.mint as string)} />
            ))}
        </View>
      )}
    </Sheet>
  )
}

function MajorChip({ mint, onPress }: { mint: string; onPress: () => void }) {
  const palette = useSheetPalette()
  const token = useSwapToken(mint).data
  if (!token) return null
  return (
    <Pressable
      accessibilityLabel={`${token.name}, ${token.symbol}`}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.major, { backgroundColor: palette.sunken }, pressed ? styles.pressed : null]}
    >
      <MarketUiLogo image={token.image} seed={token.mint} size={24} symbol={token.symbol} />
      <Txt variant="bodyStrong">{token.symbol}</Txt>
    </Pressable>
  )
}

function SearchField({ onChange, value }: { onChange: (value: string) => void; value: string }) {
  const copy = useCopy(SWAP_COPY)
  const palette = useSheetPalette()
  return (
    <View style={[styles.field, { backgroundColor: palette.sunken }]}>
      <Icon color={palette.text3} name="magnifying-glass" size={20} />
      <TextInput
        accessibilityLabel={copy.searchPlaceholder}
        autoCapitalize="none"
        autoCorrect={false}
        onChangeText={onChange}
        placeholder={copy.searchPlaceholder}
        placeholderTextColor={palette.text3}
        selectionColor={palette.accent}
        style={[styles.input, textStyle('body', 500), { color: palette.text }]}
        value={value}
      />
      {value ? (
        <IconButton accessibilityLabel={copy.clearSearch} color={palette.text3} icon="x" onPress={() => onChange('')} />
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  field: {
    alignItems: 'center',
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: space[2],
    minHeight: 48,
    paddingHorizontal: space[3],
  },
  input: { flex: 1, paddingVertical: space[2] },
  major: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: space[2],
    minHeight: 44,
    paddingLeft: space[2],
    paddingRight: space[4],
  },
  majors: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  pressed: { opacity: 0.8 },
})
