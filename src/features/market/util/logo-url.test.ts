import { describe, expect, it, jest } from '@jest/globals'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { logoThroughEdge } from './logo-url'

jest.mock('@/core/config', () => ({ MARKET_EDGE_URL: 'https://edge.test' }))

// A token logo is never fetched from the image host by the phone: Edge fetches it.

describe('token logos through Edge', () => {
  it('sends every https logo through Edge, once', () => {
    const logo = 'https://coin-images.coingecko.com/coins/images/4128/large/solana.png?1696504756'
    const through = logoThroughEdge(logo)
    expect(through).toBe(`https://edge.test/logo?u=${encodeURIComponent(logo)}`)
    expect(logoThroughEdge(through)).toBe(through)
  })

  it('draws no picture for an address that is not https, nor for none', () => {
    expect(logoThroughEdge('http://coin-images.coingecko.com/a.png')).toBeNull()
    expect(logoThroughEdge('data:image/svg+xml,<svg/>')).toBeNull()
    expect(logoThroughEdge(null)).toBeNull()
  })

  it('is the address the logo component draws', () => {
    const source = readFileSync(join(__dirname, '..', 'ui', 'market-ui-parts.tsx'), 'utf8')
    expect(source).toContain('const shown = logoThroughEdge(image)')
    expect(source).toContain('source={{ uri: shown }}')
  })
})
