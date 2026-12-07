import { describe, expect, it } from '@jest/globals'
import type { TokenCardData, TokenPool } from '@/features/market/data-access/token-card'

import { formatAge, formatPercent, formatScore, formatUsd } from './format'
import {
  CARD_STATE_TEXT,
  cardState,
  cardStateText,
  explainCard,
  riskSignals,
  type RiskSignal,
  type SignalId,
} from './risk-signals'

const AS_OF = '2026-12-06T02:02:50.562Z'
const HOUR = 3_600_000
const DAY = 24 * HOUR

const pool = (overrides: Partial<TokenPool> = {}): TokenPool => ({
  address: null,
  buys24h: 7400,
  createdAt: '2026-05-01T00:00:04Z',
  dex: 'orca',
  liquidityUsd: 186_442,
  name: 'Bonk / SOL',
  sells24h: 9133,
  volume24hUsd: 317_080,
  ...overrides,
})

// Shaped like the provider's answer for a large meme token (06.12), with every fact on the calm side.
const calm: TokenCardData = {
  asOf: AS_OF,
  attribution: [],
  change24hPercent: 7.01,
  developerSharePercent: 0,
  freezeAuthority: 'renounced',
  gtScore: 75.58,
  holders: { count: 1_015_134, rest: 38.09, top10: 40.78, top11to20: 9.77, top21to40: 11.36 },
  honeypot: 'no',
  liquidityUsd: 1_280_079.39,
  marketCapUsd: 155_311_686,
  mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  mintAuthority: 'renounced',
  name: 'Bonk',
  pools: [pool(), pool({ createdAt: '2026-05-01T01:00:00Z', liquidityUsd: 61_063, name: 'Bonk / USDC' })],
  priceUsd: 0.000001765,
  symbol: 'Bonk',
  volume24hUsd: 645_789,
}

const signal = (card: TokenCardData, id: SignalId): RiskSignal => {
  const found = riskSignals(card).find((item) => item.id === id)
  if (!found) throw new Error(`no ${id} signal`)
  return found
}
const level = (card: TokenCardData, id: SignalId) => signal(card, id).level

/** A card whose only pool is `ageMs` old at the card's "as of" time. */
const agedCard = (ageMs: number): TokenCardData => ({
  ...calm,
  pools: [pool({ createdAt: new Date(Date.parse(AS_OF) - ageMs).toISOString() })],
})

describe('risk engine (A-11, thresholds v0.2)', () => {
  it('gives the eight documented signals in the documented order', () => {
    expect(riskSignals(calm).map((item) => item.id)).toEqual([
      'score',
      'liquidity',
      'honeypot',
      'mint',
      'freeze',
      'concentration',
      'developer',
      'age',
    ])
  })

  it('stays calm only when no signal needs attention, and says so in words', () => {
    const signals = riskSignals(calm)
    expect(signals.every((item) => item.level === 'ok')).toBe(true)
    expect(cardState(signals)).toBe('calm')
    expect(CARD_STATE_TEXT.calm).toBe('No obvious risk signals')
  })

  it('grades GT Score in whole points as shown: caution 40–69, danger below 40', () => {
    expect(level({ ...calm, gtScore: 39 }, 'score')).toBe('danger')
    expect(level({ ...calm, gtScore: 39.4 }, 'score')).toBe('danger')
    expect(level({ ...calm, gtScore: 40 }, 'score')).toBe('caution')
    expect(level({ ...calm, gtScore: 69 }, 'score')).toBe('caution')
    expect(level({ ...calm, gtScore: 69.4 }, 'score')).toBe('caution')
    expect(level({ ...calm, gtScore: 69.5 }, 'score')).toBe('ok')
    expect(level({ ...calm, gtScore: 70 }, 'score')).toBe('ok')
    expect(signal({ ...calm, gtScore: 69.5 }, 'score').value).toBe('70 / 100')
  })

  it("grades the largest pool's liquidity: caution under $10K, danger under $1K", () => {
    const largest = (liquidityUsd: number) => ({ ...calm, pools: [pool({ liquidityUsd })] })
    expect(level(largest(999.99), 'liquidity')).toBe('danger')
    expect(level(largest(1_000), 'liquidity')).toBe('caution')
    expect(level(largest(9_999.99), 'liquidity')).toBe('caution')
    expect(level(largest(10_000), 'liquidity')).toBe('ok')
    // The shown amount never rounds up across the threshold.
    expect(signal(largest(9_999.99), 'liquidity').value).toBe('$9.9K')
  })

  it('reads the largest pool, not the total across pools', () => {
    const thin = {
      ...calm,
      liquidityUsd: 5_000_000,
      pools: [pool({ liquidityUsd: 4_000 }), pool({ liquidityUsd: 2_500 })],
    }
    expect(signal(thin, 'liquidity')).toMatchObject({ level: 'caution', value: '$4.0K' })
  })

  it('turns a flagged honeypot into a danger state', () => {
    const flagged = { ...calm, honeypot: 'yes' as const }
    expect(signal(flagged, 'honeypot')).toMatchObject({ level: 'danger', value: 'Flagged' })
    expect(cardState(riskSignals(flagged))).toBe('danger')
  })

  it('treats an unknown honeypot result as a caution with little data', () => {
    expect(signal({ ...calm, honeypot: null }, 'honeypot')).toMatchObject({
      level: 'caution',
      missing: true,
      value: 'No data',
    })
  })

  it('flags issuer rights: minting is a caution, freezing a danger', () => {
    expect(level({ ...calm, mintAuthority: 'active' }, 'mint')).toBe('caution')
    expect(cardState(riskSignals({ ...calm, mintAuthority: 'active' }))).toBe('caution')
    expect(level({ ...calm, freezeAuthority: 'active' }, 'freeze')).toBe('danger')
    expect(cardState(riskSignals({ ...calm, freezeAuthority: 'active' }))).toBe('danger')
  })

  it('grades the top 10 holders as shown: caution above 50%, danger above 80%', () => {
    const top10 = (value: number) => ({ ...calm, holders: { ...calm.holders, top10: value } })
    expect(level(top10(50), 'concentration')).toBe('ok')
    expect(level(top10(50.04), 'concentration')).toBe('ok')
    expect(level(top10(50.1), 'concentration')).toBe('caution')
    expect(level(top10(80), 'concentration')).toBe('caution')
    expect(level(top10(80.1), 'concentration')).toBe('danger')
  })

  it("grades the developer's share: caution above 10%, danger above 30%", () => {
    const developer = (value: number) => ({ ...calm, developerSharePercent: value })
    expect(level(developer(10), 'developer')).toBe('ok')
    expect(level(developer(10.1), 'developer')).toBe('caution')
    expect(level(developer(30), 'developer')).toBe('caution')
    expect(level(developer(30.1), 'developer')).toBe('danger')
  })

  it('grades the age of the oldest pool: caution under 7 days, danger under 24 hours', () => {
    expect(signal(agedCard(DAY - 60_000), 'age')).toMatchObject({ level: 'danger', value: '23+ hours' })
    expect(signal(agedCard(DAY), 'age')).toMatchObject({ level: 'caution', value: '1+ days' })
    expect(signal(agedCard(7 * DAY - 60_000), 'age')).toMatchObject({ level: 'caution', value: '6+ days' })
    expect(signal(agedCard(7 * DAY), 'age')).toMatchObject({ level: 'ok', value: '7+ days' })
    expect(cardState(riskSignals(agedCard(2 * HOUR)))).toBe('danger')
  })

  it('takes the oldest of the pools for the age', () => {
    const card = {
      ...calm,
      pools: [pool({ createdAt: '2026-12-06T00:00:00Z' }), pool({ createdAt: '2026-11-01T00:00:00Z' })],
    }
    expect(signal(card, 'age')).toMatchObject({ level: 'ok', value: '35+ days' })
  })

  it('turns every missing fact into a caution with a "little data" note, never a zero', () => {
    const empty: TokenCardData = {
      ...calm,
      developerSharePercent: null,
      freezeAuthority: null,
      gtScore: null,
      holders: { count: null, rest: null, top10: null, top11to20: null, top21to40: null },
      honeypot: null,
      liquidityUsd: null,
      mintAuthority: null,
      pools: [],
      volume24hUsd: null,
    }
    const signals = riskSignals(empty)
    expect(signals).toHaveLength(8)
    for (const item of signals) {
      expect(item).toMatchObject({ level: 'caution', missing: true, value: 'No data' })
      expect(item.note).toMatch(/^Little data: /)
    }
    expect(cardState(signals)).toBe('caution')
  })

  it('shows missing data as "No data", never as zero', () => {
    expect([formatUsd(null), formatPercent(null), formatScore(null), formatAge(null)]).toEqual([
      'No data',
      'No data',
      'No data',
      'No data',
    ])
  })

  it('never calls a token safe, verified or audited', () => {
    const cards: TokenCardData[] = [
      calm,
      { ...calm, freezeAuthority: 'active', honeypot: 'yes', mintAuthority: 'active' },
      { ...calm, gtScore: 20, developerSharePercent: 45, holders: { ...calm.holders, top10: 91 } },
      { ...agedCard(HOUR / 2), honeypot: null, gtScore: null, developerSharePercent: null },
    ]
    const texts = cards.flatMap((card) => {
      const signals = riskSignals(card)
      return [...signals.flatMap((item) => [item.label, item.note, item.value]), ...explainCard(card, signals)]
    })
    texts.push(...Object.values(CARD_STATE_TEXT))
    expect(texts.join(' ')).not.toMatch(/\b(safe|safety|verified|audit\w*)\b/i)
  })
})

describe('explanation', () => {
  it('explains a calm card in two sentences', () => {
    expect(explainCard(calm, riskSignals(calm))).toEqual([
      'Bonk has $247.5K of liquidity in its 2 largest pools, $645.7K traded in 24 hours and 1,015,134 holders.',
      'None of the checks below shows a notable risk signal.',
    ])
  })

  it("counts pool liquidity like the signal, not the token's one-sided total", () => {
    // Live shape of a young token (06.12): its own side of all pools is smaller than one whole pool.
    const young = { ...calm, liquidityUsd: 5_300, pools: [pool({ liquidityUsd: 9_000 })] }
    const [first] = explainCard(young, riskSignals(young))
    expect(first).toContain('$9.0K of liquidity in its largest pool')
    expect(first).not.toContain('$5.3K')
    expect(signal(young, 'liquidity').value).toBe('$9.0K')
  })

  it('names the strongest measured signal, danger before caution', () => {
    const card = { ...calm, freezeAuthority: 'active' as const, holders: { ...calm.holders, top10: 62.3 } }
    expect(explainCard(card, riskSignals(card))[1]).toBe("The issuer can freeze holders' tokens.")
    const caution = { ...calm, holders: { ...calm.holders, top10: 62.3 } }
    expect(explainCard(caution, riskSignals(caution))[1]).toBe(
      'The 10 largest holders have 62.3% of the supply and can move the price.',
    )
  })

  it('says when data is missing instead of inventing a reason', () => {
    const card = { ...calm, developerSharePercent: null, honeypot: null }
    expect(explainCard(card, riskSignals(card))[1]).toBe(
      'Little data on honeypot check and developer share, so read the signals with care.',
    )
  })

  it('leaves out facts it does not have', () => {
    const card = { ...calm, holders: { ...calm.holders, count: null }, pools: [] }
    expect(explainCard(card, riskSignals(card))[0]).toBe('Bonk has $645.7K traded in 24 hours.')
    const bare = { ...card, volume24hUsd: null }
    expect(explainCard(bare, riskSignals(bare))[0]).toBe('There is little market data on Bonk yet.')
  })
})

describe('Ukrainian words (the same rules)', () => {
  it('gives the same levels in both languages and says "Немає даних" for missing data', () => {
    const card = { ...calm, developerSharePercent: null, freezeAuthority: 'active' as const }
    const en = riskSignals(card)
    const uk = riskSignals(card, 'uk')
    expect(uk.map((item) => item.level)).toEqual(en.map((item) => item.level))
    expect(uk.find((item) => item.id === 'developer')).toMatchObject({ missing: true, value: 'Немає даних' })
    expect(uk.find((item) => item.id === 'developer')?.note).toMatch(/^Мало даних: /)
  })

  it('writes Ukrainian numbers with a decimal comma and a space before the per cent sign', () => {
    expect(formatUsd(645_789, 'uk')).toBe('$645,7 тис.')
    expect(formatPercent(40.78, 'uk')).toBe('40,8 %')
    expect(formatAge(9 * DAY, 'uk')).toBe('9+ дн.')
  })

  it('explains a calm card in two Ukrainian sentences', () => {
    expect(explainCard(calm, riskSignals(calm, 'uk'), 'uk')).toEqual([
      'Bonk: $247,5 тис. ліквідності в 2 найбільших пулах, $645,7 тис. торгів за добу і 1 015 134 власників.',
      'Жодна з перевірок нижче не показує помітного сигналу ризику.',
    ])
  })

  it('never calls a token safe, verified or audited in Ukrainian either', () => {
    const cards: TokenCardData[] = [
      calm,
      { ...calm, freezeAuthority: 'active', honeypot: 'yes', mintAuthority: 'active' },
      { ...agedCard(HOUR / 2), honeypot: null, gtScore: null, developerSharePercent: null },
    ]
    const texts = cards.flatMap((card) => {
      const signals = riskSignals(card, 'uk')
      return [...signals.flatMap((item) => [item.label, item.note, item.value]), ...explainCard(card, signals, 'uk')]
    })
    texts.push(cardStateText('calm', 'uk'), cardStateText('caution', 'uk'), cardStateText('danger', 'uk'))
    expect(texts.join(' ')).not.toMatch(/безпечн|перевірен|аудит|надійн/i)
  })
})
