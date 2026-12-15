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

  it('wraps the periods under the chart’s low-high line, so a sum is never cut or shrunk', () => {
    expect(rows.rangeRow).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' })
    keepsItsWidth(rows.rangeText)
  })

  it('wraps the pill and the (i) under the pool trades caption, so it never shrinks to an ellipsis', () => {
    expect(rows.captionRow).toMatchObject({ flexDirection: 'row', flexWrap: 'wrap' })
    keepsItsWidth(rows.caption)
  })
})
