import { describe, expect, it } from '@jest/globals'
import type { TokenCardData } from '@/features/market/data-access/token-card'

import { cardState, explainCard, formatUsd, riskSignals } from './risk-signals'

// Shaped like the provider's answer for a large meme token (06.12): wide liquidity, a concentrated top 10.
const card: TokenCardData = {
  asOf: '2026-12-06T02:02:50.562Z',
  attribution: [],
  change24hPercent: 7.01,
  freezeAuthority: 'renounced',
  gtScore: 75.58,
  holders: { count: 1_015_134, rest: 38.09, top10: 40.78, top11to20: 9.77, top21to40: 11.36 },
  honeypot: null,
  liquidityUsd: 1_280_079.39,
  marketCapUsd: 155_311_686,
  mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  mintAuthority: 'renounced',
  name: 'Bonk',
  pools: [],
  priceUsd: 0.000001765,
  symbol: 'Bonk',
  volume24hUsd: 645_789,
}

describe('risk signals', () => {
  it('gives at least five signals and flags the concentrated top 10', () => {
    const signals = riskSignals(card)
    expect(signals.length).toBeGreaterThanOrEqual(5)
    expect(signals.find((signal) => signal.id === 'concentration')?.level).toBe('caution')
    expect(cardState(signals)).toBe('caution')
  })

  it('shows missing data as "No data", never as zero', () => {
    const honeypot = riskSignals(card).find((signal) => signal.id === 'honeypot')
    expect(honeypot).toMatchObject({ level: 'unknown', value: 'No data' })
    expect(formatUsd(null)).toBe('No data')
  })

  it('turns an active freeze right into a danger state', () => {
    expect(cardState(riskSignals({ ...card, freezeAuthority: 'active' }))).toBe('danger')
  })

  it('never calls a token safe', () => {
    const calm = { ...card, holders: { ...card.holders, top10: 20 } }
    const texts = [
      ...riskSignals(calm).flatMap((signal) => [signal.note, signal.value]),
      ...explainCard(calm, riskSignals(calm)),
    ]
    expect(cardState(riskSignals(calm))).toBe('calm')
    expect(texts.join(' ')).not.toMatch(/\bsafe\b/i)
  })

  it('explains the card in two sentences', () => {
    const [first, second] = explainCard(card, riskSignals(card))
    expect(first).toBe('Bonk has $1.28M of liquidity and 1,015,134 holders.')
    expect(second).toContain('top 10 holders 40.8%')
  })
})
