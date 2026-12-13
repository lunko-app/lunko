import { useStore } from '@nanostores/react'
import { useMemo, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { DESKTOP_COPY } from '@/desktop/desktop-copy'
import { $chosenAsset } from '@/desktop/chosen-asset'
import type { MarketItem } from '@/features/market/data-access/market-screen'
import { MarketFeatureAsset } from '@/features/market/market-feature-asset'
import { assetRoute, MarketFeatureScreen } from '@/features/market/market-feature-screen'
import { MarketSelection, MarketShownQuote, selectionKey, type ShownQuote } from '@/features/market/ui/market-selection'
import { useCopy } from '@/i18n/language'
import { Icon } from '@/ui/icon'
import { layout, radius, space, usePalette } from '@/ui/look'
import { Txt } from '@/ui/text'
import { useWideWindow } from '@/ui/wide'

// The Market on a computer: the phone's own list and asset page. A wide window shows them side by
// side and keeps the list as it is while assets change on the right; a narrow one shows one at a time.
// The chosen asset lives in memory ($chosenAsset), never in the address (see ../chosen-asset.ts).
// Side by side, the screen shows one price for the chosen asset: its row takes the price and the day's
// change from the asset's own answer, the one its card shows (MarketShownQuote).

export default function MarketPane() {
  const wide = useWideWindow()
  const palette = usePalette()
  const params = useStore($chosenAsset)
  const chosen = params ? selectionKey(params.kind ?? '', params.id ?? '') : null
  const open = (item: MarketItem) => $chosenAsset.set(assetRoute(item).params)
  // Whether the list shows the stocks' line: a stock beside it then does not say it a second time.
  const [listNote, setListNote] = useState(false)
  const [quote, setQuote] = useState<ShownQuote | null>(null)
  const shown = useMemo(() => ({ quote, report: setQuote }), [quote])

  if (!wide) {
    return params ? (
      <MarketFeatureAsset key={chosen} onBack={() => $chosenAsset.set(null)} params={params} />
    ) : (
      <MarketFeatureScreen back={false} onOpen={open} />
    )
  }

  return (
    <MarketShownQuote.Provider value={shown}>
      <View style={styles.row}>
        <View style={[styles.list, { borderRightColor: palette.border }]}>
          <MarketSelection.Provider value={chosen}>
            <MarketFeatureScreen back={false} onOpen={open} onStockNote={setListNote} />
          </MarketSelection.Provider>
        </View>
        <View style={styles.detail}>
          {params ? (
            <View style={styles.column}>
              <MarketFeatureAsset back={false} key={chosen} params={params} stockNote={!listNote} />
            </View>
          ) : (
            <PickAsset />
          )}
        </View>
      </View>
    </MarketShownQuote.Provider>
  )
}

/** The right pane before an asset is chosen. */
function PickAsset() {
  const copy = useCopy(DESKTOP_COPY)
  const palette = usePalette()
  return (
    <View style={styles.empty}>
      <View style={[styles.emptyIcon, { backgroundColor: palette.accentTint }]}>
        <Icon color={palette.accentText} name="chart-line-up" size={space[6]} />
      </View>
      <Txt align="center" tone="secondary" variant="callout">
        {copy.pickAsset}
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  column: { alignSelf: 'center', flex: 1, maxWidth: layout.cardMaxWidth, width: '100%' },
  detail: { flex: 1, overflow: 'hidden' },
  empty: { alignItems: 'center', flex: 1, gap: space[3], justifyContent: 'center', padding: space[8] },
  emptyIcon: {
    alignItems: 'center',
    borderRadius: radius.pill,
    height: space[12],
    justifyContent: 'center',
    width: space[12],
  },
  list: { borderRightWidth: StyleSheet.hairlineWidth, flex: 1, maxWidth: layout.cardMaxWidth, overflow: 'hidden' },
  row: { flex: 1, flexDirection: 'row' },
})
