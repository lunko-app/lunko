import { describe, expect, it, jest } from '@jest/globals'

import { createEdgeAssistant } from '@/adapters/assistant/edge-assistant'
import type { TokenCardData } from '@/features/market/data-access/token-card'
import {
  buildPublicCardPayload,
  resolveCardExplanation,
  validateClientExplanation,
} from '@/features/market/data-access/ai-explain'
import { riskSignals } from '@/features/market/util/risk-signals'

jest.mock('@/core/config', () => ({ EDGE_URL: 'http://edge.test', MARKET_EDGE_URL: 'http://edge.test' }))

const SKR = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'

const SAMPLE_CARD: TokenCardData = {
  asOf: '2026-12-11T10:00:00.000Z',
  attribution: [
    { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com/' },
    { text: 'On-chain data provided by GeckoTerminal', url: 'https://www.geckoterminal.com/' },
  ],
  change24hPercent: 6.8,
  developerSharePercent: 0,
  freezeAuthority: 'renounced',
  gtScore: 86,
  gtScoreParts: null,
  holderList: null,
  holders: { count: 148_210, rest: 61.6, top10: 18.4, top11to20: 11, top21to40: 9 },
  holdersSeenBy: '2026-04-01T00:00:00.000Z',
  honeypot: 'no',
  liquidityUsd: 4_310_000,
  marketCapUsd: 62_000_000,
  mint: SKR,
  mintAuthority: 'renounced',
  name: 'Seeker',
  pairedLiquidity: { pools: 2, usd: 4_310_000 },
  pools: [],
  priceUsd: 0.0428,
  symbol: 'SKR',
  volume24hUsd: 1_856_000,
}

describe('Edge AI explanation gateway client & fallback (T-223, lunko-ai)', () => {
  it('posts only public CoinGecko metrics + risk signals (never chat text) and preserves ai mark metadata', async () => {
    const captured: { body: Record<string, unknown>; url: string }[] = []
    const assistant = createEdgeAssistant({
      edgeUrl: 'https://edge.example',
      fetchImpl: (async (input: RequestInfo | URL, init?: RequestInit) => {
        captured.push({
          body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
          url: String(input),
        })
        return new Response(
          JSON.stringify({
            ai: { by: 'lunko', role: 'wrote' },
            asOf: '2026-12-11T10:00:01.000Z',
            cache: 'miss',
            dataClass: 'public',
            explanation:
              'Minting and freezing on Seeker (SKR) are closed, pools hold $4.31M in SOL and USDC, and top 10 holders own 18.4%. Recent trades lean 62% toward buys — signals, not a verdict.',
            source: 'ai',
          }),
          { headers: { 'content-type': 'application/json' }, status: 200 },
        )
      }) as typeof fetch,
    })

    const signals = riskSignals(SAMPLE_CARD, 'en')
    const payload = buildPublicCardPayload(SAMPLE_CARD, signals, null, 'en')
    const result = await resolveCardExplanation(assistant, payload, SAMPLE_CARD, signals)

    expect(captured).toHaveLength(1)
    expect(captured[0]?.url).toBe('https://edge.example/ai/explain')
    expect(captured[0]?.body.dataClass).toBe('public')
    expect(captured[0]?.body.lang).toBe('en')
    expect(captured[0]?.body).not.toHaveProperty('messages')
    expect(captured[0]?.body).not.toHaveProperty('chatText')

    expect(result.source).toBe('ai')
    expect(result.ai).toEqual({ by: 'lunko', role: 'wrote' })
    expect(result.text).toContain('Seeker (SKR)')
  })

  it('falls back to deterministic per-flag templates when Edge is offline, rate-limited (429), or returns unsafe buy advice', async () => {
    const signals = riskSignals(SAMPLE_CARD, 'uk')
    const payload = buildPublicCardPayload(SAMPLE_CARD, signals, null, 'uk')

    const rateLimited = createEdgeAssistant({
      edgeUrl: 'https://edge.example',
      fetchImpl: (async () => new Response('rate limit', { status: 429 })) as typeof fetch,
    })
    const fallback429 = await resolveCardExplanation(rateLimited, payload, SAMPLE_CARD, signals)
    expect(fallback429.source).toBe('template')
    expect(fallback429.ai).toBeNull()
    expect(fallback429.text.length).toBeGreaterThan(20)

    const misbehaving = createEdgeAssistant({
      edgeUrl: 'https://edge.example',
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            ai: { by: 'lunko', role: 'wrote' },
            dataClass: 'public',
            explanation: 'This token is 100% safe and you should buy now!',
            source: 'ai',
          }),
          { status: 200 },
        )) as typeof fetch,
    })
    const guarded = await resolveCardExplanation(misbehaving, payload, SAMPLE_CARD, signals)
    expect(guarded.source).toBe('template')
    expect(guarded.ai).toBeNull()
    expect(validateClientExplanation('This token is safe to buy right now.')).toBeNull()
  })
})
