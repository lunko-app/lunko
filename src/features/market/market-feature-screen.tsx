import { useLocalSearchParams, useRouter } from 'expo-router'
import { type ReactNode, useContext, useEffect, useMemo, useState } from 'react'
import { StyleSheet, TextInput, View } from 'react-native'

import {
  MARKET_SECTIONS,
  type MarketItem,
  type MarketSection,
  type Sourced,
  useMarketList,
  useMarketSearch,
  useTrending,
} from '@/features/market/data-access/market-screen'
import { type ListMode, MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { MarketShownQuote, shownQuoteForList } from '@/features/market/ui/market-selection'
import { MarketUiRow, MarketUiSkeleton, MarketUiSource } from '@/features/market/ui/market-ui-parts'
import { useCopy } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { ChipRow, Segmented } from '@/ui/controls'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Card, Screen } from '@/ui/surface'
import { Txt, textStyle } from '@/ui/text'

// The Market: four sections — crypto, memes, real-world assets and tokenized stocks —
// each with its top list, trending, gainers, losers and volume, and one search over all of them.
// Data comes from Lunko Edge with its source and "as of"; Lunko explains, never advises.

const MODES: Record<MarketSection, readonly ListMode[]> = {
  crypto: ['cap', 'trending', 'gainers', 'losers', 'volume'],
  memes: ['cap', 'trending', 'gainers', 'losers', 'volume'],
  rwa: ['cap', 'gainers', 'losers', 'volume'],
  stocks: ['cap', 'gainers', 'losers', 'volume'],
}

function isSection(value: unknown): value is MarketSection {
  return typeof value === 'string' && (MARKET_SECTIONS as readonly string[]).includes(value)
}

/** The asset page's address for a list item: everything it needs to draw its top at once. */
export function assetRoute(item: MarketItem) {
  const params: Record<string, string> = { id: item.id, kind: item.kind, name: item.name, symbol: item.symbol }
  if (item.mint) params.mint = item.mint
  if (item.image) params.image = item.image
  if (item.stock) params.ticker = item.stock.ticker
  return { params, pathname: '/asset' as const }
}

/**
 * `back: false` for a screen that is a place of its own (the computer's Market pane); `onOpen`
 * replaces opening the asset page, so a wide window can show the asset beside the list;
 * `onStockNote` hears whether the list shows the stocks' line, so a stock beside it need not repeat it.
 */
export function MarketFeatureScreen({
  back = true,
  onOpen,
  onStockNote,
}: { back?: boolean; onOpen?: (item: MarketItem) => void; onStockNote?: (shown: boolean) => void } = {}) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const router = useRouter()
  const params = useLocalSearchParams<{ section?: string }>()
  const [section, setSection] = useState<MarketSection>(isSection(params.section) ? params.section : 'crypto')
  const [mode, setMode] = useState<ListMode>('cap')
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const shownMode = MODES[section].includes(mode) ? mode : 'cap'
  const stockNoteShown = section === 'stocks' && !searching
  useEffect(() => {
    onStockNote?.(stockNoteShown)
  }, [onStockNote, stockNoteShown])

  function chooseSection(next: MarketSection) {
    setSection(next)
    if (!MODES[next].includes(mode)) setMode('cap')
  }

  function closeSearch() {
    setSearching(false)
    setQuery('')
  }

  const open = onOpen ?? ((item: MarketItem) => router.push(assetRoute(item)))

  return (
    <Screen
      header={
        searching ? (
          <SearchField onChange={setQuery} onClose={closeSearch} value={query} />
        ) : (
          <View style={styles.header}>
            {back ? (
              <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
            ) : null}
            <Txt accessibilityRole="header" style={styles.title} variant="title2">
              {copy.market}
            </Txt>
            <IconButton accessibilityLabel={copy.search} icon="magnifying-glass" onPress={() => setSearching(true)} />
          </View>
        )
      }
    >
      {searching ? (
        <SearchResults onOpen={open} query={query} />
      ) : (
        <>
          <Segmented
            items={MARKET_SECTIONS.map((id) => ({ id, label: copy.sections[id].title }))}
            onSelect={chooseSection}
            selected={section}
          />
          <ChipRow
            items={MODES[section].map((id) => ({ id, label: copy.modes[id] }))}
            onSelect={setMode}
            selected={shownMode}
          />
          {section === 'stocks' ? (
            <Txt tone="secondary" variant="footnote">
              {copy.stockNote}
            </Txt>
          ) : null}
          <SectionList mode={shownMode} onOpen={open} section={section} />
        </>
      )}
    </Screen>
  )
}

function SectionList({
  mode,
  onOpen,
  section,
}: {
  mode: ListMode
  onOpen: (item: MarketItem) => void
  section: MarketSection
}) {
  const trendingMode = mode === 'trending'
  const list = useMarketList(section, trendingMode ? 'cap' : mode, !trendingMode)
  const trending = useTrending(trendingMode)
  if (trendingMode) {
    const data = trending.data
    return (
      <AssetList
        answer={data ? { ...data, data: section === 'memes' ? data.data.solana : data.data.coins } : undefined}
        failed={trending.isError}
        onOpen={onOpen}
        onRetry={() => void trending.refetch()}
      />
    )
  }
  const data = list.data
  return (
    <ListQuote mode={mode}>
      <AssetList
        answer={data ? { ...data, data: data.data.items } : undefined}
        failed={list.isError}
        onOpen={onOpen}
        onRetry={() => void list.refetch()}
      />
    </ListQuote>
  )
}

/** The rows of Rising and Falling keep the list's own figures (see shownQuoteForList); a phone provides none. */
function ListQuote({ children, mode }: { children: ReactNode; mode: ListMode }) {
  const outer = useContext(MarketShownQuote)
  const value = useMemo(() => (outer ? { ...outer, quote: shownQuoteForList(mode, outer.quote) } : null), [mode, outer])
  if (!outer) return children
  return <MarketShownQuote.Provider value={value}>{children}</MarketShownQuote.Provider>
}

function AssetList({
  answer,
  failed,
  onOpen,
  onRetry,
}: {
  answer: Sourced<MarketItem[]> | undefined
  failed: boolean
  onOpen: (item: MarketItem) => void
  onRetry: () => void
}) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  if (!answer) {
    if (failed) {
      return (
        <Card style={styles.problem}>
          <Txt tone="secondary" variant="body">
            {copy.unavailable}
          </Txt>
          <Button icon="arrow-clockwise" kind="secondary" onPress={onRetry} size="small">
            {copy.tryAgain}
          </Button>
        </Card>
      )
    }
    return (
      <Card padded={false} style={styles.list}>
        <MarketUiSkeleton />
      </Card>
    )
  }
  return (
    <>
      {answer.data.length > 0 ? (
        <Card padded={false} style={styles.list}>
          {answer.data.map((item) => (
            <MarketUiRow item={item} key={`${item.kind}:${item.id}`} onPress={() => onOpen(item)} />
          ))}
        </Card>
      ) : (
        <Txt tone="secondary" variant="body">
          {copy.noResults}
        </Txt>
      )}
      <View style={styles.footer}>
        <MarketUiSource asOf={answer.asOf} attribution={answer.attribution} stale={answer.stale} />
        <Txt tone="tertiary" variant="footnote">
          {copy.notAdvice}
        </Txt>
      </View>
    </>
  )
}

function SearchResults({ onOpen, query }: { onOpen: (item: MarketItem) => void; query: string }) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const search = useMarketSearch(query)
  if (query.trim().length < 2) {
    return (
      <Txt tone="secondary" variant="body">
        {copy.typeMore}
      </Txt>
    )
  }
  return (
    <AssetList answer={search.data} failed={search.isError} onOpen={onOpen} onRetry={() => void search.refetch()} />
  )
}

function SearchField({
  onChange,
  onClose,
  value,
}: {
  onChange: (value: string) => void
  onClose: () => void
  value: string
}) {
  const copy = useCopy(MARKET_SCREEN_COPY)
  const palette = usePalette()
  return (
    <View style={styles.header}>
      <View style={[styles.field, { backgroundColor: palette.surface, borderColor: palette.border }]}>
        <Icon color={palette.text3} name="magnifying-glass" size={20} />
        <TextInput
          accessibilityLabel={copy.search}
          autoCapitalize="none"
          autoCorrect={false}
          autoFocus
          onChangeText={onChange}
          placeholder={copy.searchPlaceholder}
          placeholderTextColor={palette.text3}
          returnKeyType="search"
          selectionColor={palette.accent}
          style={[styles.input, textStyle('body', 500), { color: palette.text }]}
          value={value}
        />
      </View>
      <IconButton accessibilityLabel={copy.closeSearch} icon="x" onPress={onClose} />
    </View>
  )
}

const styles = StyleSheet.create({
  field: {
    alignItems: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    flex: 1,
    flexDirection: 'row',
    gap: space[2],
    minHeight: 48,
    paddingHorizontal: space[3],
  },
  footer: { gap: space[2] },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2], paddingTop: space[2] },
  input: { flex: 1, paddingVertical: space[2] },
  list: { paddingHorizontal: space[1], paddingVertical: space[1] },
  problem: { gap: space[3] },
  title: { flex: 1 },
})
