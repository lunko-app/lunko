import { StyleSheet } from 'react-native'

import { space } from '@/ui/look'

/** The token logo's size in the card's head. */
export const CARD_HEAD_LOGO = 44

/**
 * The rows of a token card that put words and sums side by side. Each row wraps instead of squeezing: when its
 * parts do not fit on one line, at any screen width or text size, the last part goes to the next line. Nothing is
 * squeezed, so a name never breaks mid-word and a sum is never cut to "0,00…" or shrunk to an unreadable size.
 * A part that grows keeps its own width as its start (never a basis of 0), or the row could not tell it is full.
 */
export const cardRows = StyleSheet.create({
  // A caption with a pill and an (i) after it ("Recent pool trades · Selling dominates (i)").
  caption: { flexGrow: 1, flexShrink: 1 },
  captionRow: { alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', gap: space[1] + 2 },
  // The head: the logo with the name and the network, then the price with its change, on the right.
  head: { alignItems: 'center', columnGap: space[3], flexDirection: 'row', flexWrap: 'wrap', rowGap: space[2] },
  headMain: { alignItems: 'center', flexDirection: 'row', flexGrow: 1, flexShrink: 1, gap: space[3] },
  headPrice: { alignItems: 'flex-end', flexGrow: 1, gap: 2 },
  headTitle: { alignItems: 'center', flexDirection: 'row', flexGrow: 1, flexShrink: 1, gap: space[1] },
  // The chart's low-high line ("0,000001757 $ – 0,000001884 $") beside the period buttons.
  rangeRow: { alignItems: 'center', columnGap: space[2], flexDirection: 'row', flexWrap: 'wrap', rowGap: space[1] },
  rangeText: { flexGrow: 1, flexShrink: 1 },
})
