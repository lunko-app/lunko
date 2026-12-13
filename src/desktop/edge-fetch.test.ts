import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'

import { routeEdgeThroughShell } from './edge-fetch'

const mockShellFetch = jest.fn(async (..._args: unknown[]) => 'shell')

jest.mock('@tauri-apps/plugin-http', () => ({ fetch: (...args: unknown[]) => mockShellFetch(...args) }))
jest.mock('@/core/config', () => ({ EDGE_URL: 'https://edge.example', MARKET_EDGE_URL: 'https://market.example' }))

const shell = globalThis as { __TAURI_INTERNALS__?: unknown }

describe('routeEdgeThroughShell', () => {
  const realFetch = globalThis.fetch
  let windowFetch: ReturnType<typeof jest.fn>

  beforeEach(() => {
    windowFetch = jest.fn(async () => 'window')
    globalThis.fetch = windowFetch as unknown as typeof fetch
    mockShellFetch.mockClear()
  })

  afterEach(() => {
    globalThis.fetch = realFetch
    delete shell.__TAURI_INTERNALS__
  })

  it('leaves the window’s fetch alone outside the desktop shell', () => {
    routeEdgeThroughShell()
    expect(globalThis.fetch).toBe(windowFetch)
  })

  it('sends only Lunko Edge requests through the shell', async () => {
    shell.__TAURI_INTERNALS__ = {}
    routeEdgeThroughShell()

    await fetch('https://edge.example/market/list?section=crypto')
    await fetch(new URL('https://market.example/coin/solana'))
    await fetch('https://coin-images.coingecko.com/coins/images/1/large/x.png')
    await fetch('https://edge.example.other.test/market')
    await fetch('http://edge.example/market')
    await fetch('/assets/logo.png')

    expect(mockShellFetch.mock.calls.map(([input]) => String(input))).toEqual([
      'https://edge.example/market/list?section=crypto',
      'https://market.example/coin/solana',
    ])
    expect(windowFetch.mock.calls.map(([input]) => String(input))).toEqual([
      'https://coin-images.coingecko.com/coins/images/1/large/x.png',
      'https://edge.example.other.test/market',
      'http://edge.example/market',
      '/assets/logo.png',
    ])
  })

  it('hands the shell a copy of the request options', async () => {
    shell.__TAURI_INTERNALS__ = {}
    routeEdgeThroughShell()
    const init = { headers: { accept: 'application/json' }, method: 'GET' }

    await fetch('https://edge.example/health', init)
    await fetch('https://edge.example/health')

    expect(mockShellFetch.mock.calls[0][1]).toEqual(init)
    expect(mockShellFetch.mock.calls[0][1]).not.toBe(init)
    expect(mockShellFetch.mock.calls[1][1]).toBeUndefined()
  })
})
