import { describe, expect, it, jest } from '@jest/globals'
import type { ViewStyle } from 'react-native'

import { cardRows } from '@/features/chats/ui/chat-ui-card-head'

// The look module opens the phone's store; the rows need only the spacing scale, the generated one.
jest.mock('@/ui/look', () => ({
  space: jest.requireActual<typeof import('@/ui/tokens.generated')>('@/ui/tokens.generated').TOKENS.space,
}))

const rows = cardRows as Record<keyof typeof cardRows, ViewStyle>

/** A part that grows from a basis of 0 hides its own width, and the row would never see that it is full. */
function keepsItsWidth(style: ViewStyle) {
  expect(style.flex).toBeUndefined()
  expect(style.flexBasis).toBeUndefined()
}

describe('the rows of a token card', () => {
  it('wraps the price under the name when they do not fit side by side, at any width or text size', () => {
    expect(rows.head).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' })
    for (const part of [rows.headMain, rows.headTitle, rows.headPrice]) keepsItsWidth(part)
    // The price is never squeezed or capped beside the name: it keeps its width, on the right, or goes down.
    expect(rows.headPrice.flexShrink).toBeUndefined()
    expect(rows.headPrice.maxWidth).toBeUndefined()
    expect(rows.headPrice).toMatchObject({ alignItems: 'flex-end', flexGrow: 1 })
  })

  it('gives the chart’s low-high line a line of its own above the periods, so a sum is never cut or shrunk', () => {
    // A column: the line takes the card's whole width, never a share beside the period buttons.
    expect(rows.range.flexDirection).toBeUndefined()
    expect(rows.rangePeriods).toMatchObject({ alignSelf: 'flex-start' })
  })

  it('keeps only the (i) beside the pool trades caption and puts the pill under it', () => {
    expect(rows.captionRow).toMatchObject({ flexDirection: 'row' })
    // No wrap: the caption takes what the (i) leaves and wraps its own words, never squeezed by a pill.
    expect(rows.captionRow.flexWrap).toBeUndefined()
    expect(rows.caption).toMatchObject({ flexGrow: 1, flexShrink: 1 })
    expect(rows.captionPill).toMatchObject({ alignSelf: 'flex-start' })
  })
})
