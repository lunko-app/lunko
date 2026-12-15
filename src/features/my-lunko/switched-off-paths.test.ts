import { describe, expect, it } from '@jest/globals'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

// Swap and Market switched off in My LUNKO open by no path. The wallet stack drops their screens while the
// switches are off, so no link, button or back step reaches them; and every place that opens them checks the
// switch first, so nothing is drawn to tap. These tests read the source: they prove where each path is gated,
// the device run shows how it looks.

const SRC = join(__dirname, '..', '..')
const read = (path: string) => readFileSync(join(SRC, path), 'utf8')

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return name === 'desktop' ? [] : filesUnder(path)
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [relative(SRC, path).replace(/\\/g, '/')] : []
  })
}

/** Every phone file that opens the swap screen, and the check it makes before showing the way there. */
const SWAP_OPENERS: Record<string, string> = {
  // The chat money bar checks the switch and offers to turn it on; the conversation only follows its tap.
  'features/chats/ui/chat-ui-conversation.tsx': 'ChatUiMoneyBar',
  'features/chats/ui/chat-ui-living-card.tsx': 'swapVisible',
  'features/market/market-feature-asset.tsx': 'swapVisible',
  'features/market/ui/stock-as-money-card.tsx': 'swapVisible',
  'features/spaces/ui/space-group-chat.tsx': 'ChatUiMoneyBar',
  'features/wallet/money-feature-home.tsx': 'swapVisible',
}

/** Every phone file that opens Market or an asset page directly, and the check it makes. */
const MARKET_OPENERS: Record<string, string> = {
  // An asset row inside Market, which is itself behind the guard.
  'features/market/market-feature-screen.tsx': 'export function MarketFeatureScreen',
  'features/market/use-open-asset.ts': 'marketVisible',
  // The Menu lists Market and the bar shows it only when Money and Lens are on (the layout's requirements).
  'features/settings/settings-feature-entry.tsx': 'resolvedBar.menuSections',
  'features/wallet/money-feature-home.tsx': 'features.lens',
  'ui/tab-bar.tsx': 'useResolvedBar',
}

describe('swap and market switched off open by no path', () => {
  it('drops Market, the asset page and Swap from the wallet stack while their switches are off', () => {
    const layout = read('app/(wallet)/_layout.tsx').replace(/\s+/g, ' ')
    expect(layout).toContain(
      '<Stack.Protected guard={marketVisible(features)}> <Stack.Screen name="market" /> <Stack.Screen name="asset" /> </Stack.Protected>',
    )
    expect(layout).toContain(
      '<Stack.Protected guard={swapVisible(features)}> <Stack.Screen name="swap" /> </Stack.Protected>',
    )
  })

  it('opens Swap only from places that check its switch first', () => {
    const openers = filesUnder(SRC).filter((path) =>
      /pathname: '\/(\(wallet\)\/)?swap'|push\('\/swap'\)/.test(read(path)),
    )
    expect(openers.sort()).toEqual(Object.keys(SWAP_OPENERS).sort())
    for (const [path, check] of Object.entries(SWAP_OPENERS)) expect(read(path)).toContain(check)
  })

  it('opens Market and asset pages only through the switch-aware opener or from Market itself', () => {
    const openers = filesUnder(SRC).filter((path) =>
      /pathname: '\/(\(wallet\)\/)?(asset|market)'|push\('\/market'\)/.test(read(path)),
    )
    expect(openers.sort()).toEqual(Object.keys(MARKET_OPENERS).sort())
    for (const [path, check] of Object.entries(MARKET_OPENERS)) expect(read(path)).toContain(check)
    expect(read('features/market/use-open-asset.ts')).toContain('if (!marketVisible(features)) return null')
    expect(read('features/my-lunko/util/layout.ts')).toContain("market: ['money', 'lens'],")
  })

  it('the chat money bar offers the switch instead of the swap while it is off', () => {
    const bar = read('features/chats/ui/chat-ui-money-bar.tsx')
    expect(bar).toContain('const featureOn = isTrade ? swapVisible(features) : features.money')
    expect(bar).toContain('copy.moneyCommand.turnOnSwap')
  })
})
