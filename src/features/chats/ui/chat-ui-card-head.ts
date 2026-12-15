import { StyleSheet } from 'react-native'

import { space } from '@/ui/look'

/** The token logo's size in the card's head. */
export const CARD_HEAD_LOGO = 44

/**
 * The rows of a token card that put words and sums side by side. Nothing is squeezed: a name never breaks
 * mid-word, and a sum is never cut to "0,00…" or shrunk to an unreadable size, at any screen width or text size.
 *
 * Only the head wraps (its parts are short: a name and a price). A row never decides to wrap around a long text:
 * Android reports a text that needs two lines narrower than it is, so the row keeps it on the line, squeezed.
 * The chart's low-high line therefore always has a line of its own above the period buttons, and the trades
 * caption shares its line only with its (i), the pill going under it.
 */
export const cardRows = StyleSheet.create({
  // "Recent pool trades (i)", with the "Selling dominates" pill on the line under it.
  caption: { flexGrow: 1, flexShrink: 1 },
  captionPill: { alignSelf: 'flex-start' },
  captionRow: { alignItems: 'center', flexDirection: 'row', gap: space[1] + 2 },
  // The head: the logo with the name and the network, then the price with its change, on the right. Each part
  // keeps its own width as its start (never a basis of 0), so the row can tell when they do not fit together:
  // then the price goes to the next line, still on the right.
  head: { alignItems: 'center', columnGap: space[3], flexDirection: 'row', flexWrap: 'wrap', rowGap: space[2] },
  headMain: { alignItems: 'center', flexDirection: 'row', flexGrow: 1, flexShrink: 1, gap: space[3] },
  headPrice: { alignItems: 'flex-end', flexGrow: 1, gap: 2 },
  headTitle: { alignItems: 'center', flexDirection: 'row', flexGrow: 1, flexShrink: 1, gap: space[1] },
  // The chart's low-high line ("0,000001757 $ – 0,000001884 $") on its own line, the period buttons under it.
  range: { gap: space[2] },
  rangePeriods: { alignSelf: 'flex-start' },
})
