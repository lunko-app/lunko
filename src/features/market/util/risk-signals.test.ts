import { describe, expect, it } from '@jest/globals'
import type { TokenCardData, TokenPool } from '@/features/market/data-access/token-card'

import { formatAge, formatPercent, formatScore, formatUsd } from './format'
import {
  CARD_STATE_TEXT,
  cardState,
  cardStateText,
  explainCard,
  liquidityOf,
  RISK_THRESHOLDS,
  riskSignals,
  signalRows,
  tokenAgeMs,
  type RiskSignal,
  type SignalId,
} from './risk-signals'
import { TOKENIZED_STOCKS } from './regulated-issuers'

const AS_OF = '2026-12-06T02:02:50.562Z'
const HOUR = 3_600_000
const DAY = 24 * HOUR

const pool = (overrides: Partial<TokenPool> = {}): TokenPool => ({
  address: null,
  buys24h: 7400,
  createdAt: '2026-05-01T00:00:04Z',
  dex: 'orca',
  liquidityUsd: 186_442,
  money: null,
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
  gtScoreParts: { holders: 68.75, info: 100, pool: 62.857, transaction: 80 },
  holders: { count: 1_015_134, rest: 38.09, top10: 40.78, top11to20: 9.77, top21to40: 11.36 },
  holdersSeenBy: '2024-10-14T00:00:00.000Z',
  honeypot: 'no',
  liquidityUsd: 1_280_079.39,
  marketCapUsd: 155_311_686,
  mint: 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
  mintAuthority: 'renounced',
  name: 'Bonk',
  pairedLiquidity: { pools: 2, usd: 1_280_079.39 },
  pools: [pool(), pool({ createdAt: '2026-05-01T01:00:00Z', liquidityUsd: 61_063, name: 'Bonk / USDC' })],
  priceUsd: 0.000001765,
  symbol: 'Bonk',
  volume24hUsd: 645_789,
}

const signal = (card: TokenCardData, id: SignalId, lang: 'en' | 'uk' = 'en'): RiskSignal => {
  const found = riskSignals(card, lang).find((item) => item.id === id)
  if (!found) throw new Error(`no ${id} signal`)
  return found
}
const level = (card: TokenCardData, id: SignalId) => signal(card, id).level

/** A card whose only sign of age is one pool `ageMs` old at the card's "as of" time. */
const agedCard = (ageMs: number): TokenCardData => ({
  ...calm,
  holdersSeenBy: null,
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

  it('keeps the thresholds of proposal v0.2', () => {
    expect(RISK_THRESHOLDS).toEqual({
      ageMs: { caution: 7 * DAY, danger: DAY },
      developerPercent: { caution: 10, danger: 30 },
      liquidityUsd: { caution: 10_000, danger: 1_000 },
      score: { caution: 70, danger: 40 },
      top10Percent: { caution: 50, danger: 80 },
    })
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
    expect(level({ ...calm, gtScore: 39.5 }, 'score')).toBe('caution')
    expect(level({ ...calm, gtScore: 40 }, 'score')).toBe('caution')
    expect(level({ ...calm, gtScore: 69 }, 'score')).toBe('caution')
    expect(level({ ...calm, gtScore: 69.4 }, 'score')).toBe('caution')
    expect(level({ ...calm, gtScore: 69.5 }, 'score')).toBe('ok')
    expect(level({ ...calm, gtScore: 70 }, 'score')).toBe('ok')
    expect(signal({ ...calm, gtScore: 69.5 }, 'score').value).toBe('70 / 100')
    expect(signal({ ...calm, gtScore: 39.4 }, 'score').note).toBe('GT Score is 39 of 100: low')
    expect(signal({ ...calm, gtScore: 52 }, 'score').note).toBe('GT Score is 52 of 100: middling')
  })

  it("grades the token's liquidity across all pools: caution under $10K, danger under $1K", () => {
    const liquidity = (usd: number) => ({ ...calm, pairedLiquidity: { pools: 1, usd } })
    expect(level(liquidity(999.99), 'liquidity')).toBe('danger')
    expect(level(liquidity(1_000), 'liquidity')).toBe('caution')
    expect(level(liquidity(9_999.99), 'liquidity')).toBe('caution')
    expect(level(liquidity(10_000), 'liquidity')).toBe('ok')
    // The shown amount never rounds up across the threshold.
    expect(signal(liquidity(9_999.99), 'liquidity').value).toBe('$9.9K')
    expect(signal(liquidity(999.99), 'liquidity').note).toBe(
      'Its pools hold only $999.99 of SOL, USDC and USDT: even a small trade can move the price a lot',
    )
  })

  it('reads the money across pools, not one pool', () => {
    // A pool priced off a token with a wrong price can look huge; the money against the token stays honest.
    const thin = { ...calm, pairedLiquidity: { pools: 1, usd: 6_200 }, pools: [pool({ liquidityUsd: 5_900_000_000 })] }
    expect(signal(thin, 'liquidity')).toMatchObject({ level: 'caution', value: '$6.2K' })
    const spread = {
      ...calm,
      pairedLiquidity: { pools: 2, usd: 40_000 },
      pools: [pool({ liquidityUsd: 4_000 }), pool({ liquidityUsd: 2_500 })],
    }
    expect(signal(spread, 'liquidity')).toMatchObject({ level: 'ok', value: '$40.0K' })
  })

  it('turns a confirmed honeypot into a danger state', () => {
    const flagged = { ...calm, honeypot: 'yes' as const }
    expect(signal(flagged, 'honeypot')).toMatchObject({ level: 'danger', missing: false, value: 'Flagged' })
    expect(cardState(riskSignals(flagged))).toBe('danger')
    expect(signal(calm, 'honeypot')).toMatchObject({ level: 'ok', value: 'Not flagged' })
  })

  it('shows a honeypot check without a result as "No data" and does not count it', () => {
    const unknown = { ...calm, honeypot: null }
    expect(signal(unknown, 'honeypot')).toMatchObject({ level: 'unknown', missing: true, value: 'No data' })
    expect(signal(unknown, 'honeypot').note).not.toMatch(/^Little data/)
    expect(cardState(riskSignals(unknown))).toBe('calm')
    expect(cardState(riskSignals({ ...unknown, mintAuthority: 'active' }))).toBe('caution')
  })

  it('flags issuer rights: minting is a caution, freezing a danger', () => {
    expect(level({ ...calm, mintAuthority: 'active' }, 'mint')).toBe('caution')
    expect(cardState(riskSignals({ ...calm, mintAuthority: 'active' }))).toBe('caution')
    expect(level({ ...calm, freezeAuthority: 'active' }, 'freeze')).toBe('danger')
    expect(cardState(riskSignals({ ...calm, freezeAuthority: 'active' }))).toBe('danger')
  })

  // Regulated stablecoins and tokenized stocks: their issuers freeze by design, matched by mint.
  it('makes a regulated issuer’s freeze right a caution, in plain words', () => {
    const regulated = [
      'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', // USDC
      'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', // USDT
      '2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo', // PYUSD
      'AAPLEDt8RpzPgXyhvFzkMBofvFSQw9gpeMCoUdPdLnB8', // AAPL, Backpack
      'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp', // AAPL, xStocks
    ]
    for (const mint of regulated) {
      const card = { ...calm, freezeAuthority: 'active' as const, mint }
      expect(level(card, 'freeze')).toBe('caution')
      expect(cardState(riskSignals(card))).toBe('caution')
      expect(signal(card, 'freeze').note).toBe(
        'The issuer can freeze this token. Regulated stablecoins and tokenized stocks work this way',
      )
      expect(signal(card, 'freeze', 'uk').note).toBe(
        'Емітент може заморозити токен. Так працюють регульовані стейблкоїни й токенізовані акції',
      )
      expect(explainCard(card, riskSignals(card))[1]).toBe(
        'The issuer can freeze this token. Regulated stablecoins and tokenized stocks work this way.',
      )
    }
    // A closed freeze right reads the same for everyone.
    expect(level({ ...calm, mint: regulated[0] }, 'freeze')).toBe('ok')
  })

  it('knows the stocks the app trades by mint: DFlow’s list of 08.12', () => {
    expect(TOKENIZED_STOCKS.size).toBe(215)
    for (const mint of TOKENIZED_STOCKS) expect(mint).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/)
  })

  it('keeps the freeze right a danger for a token that only takes a regulated name', () => {
    const fake = {
      ...calm,
      freezeAuthority: 'active' as const,
      mint: 'FakeUsdc11111111111111111111111111111111111',
      name: 'USD Coin',
      symbol: 'USDC',
    }
    expect(level(fake, 'freeze')).toBe('danger')
    expect(signal(fake, 'freeze').note).toBe("The issuer can freeze holders' tokens")
  })

  it('grades the top 10 holders as shown: caution above 50%, danger above 80%', () => {
    const top10 = (value: number) => ({ ...calm, holders: { ...calm.holders, top10: value } })
    expect(level(top10(50), 'concentration')).toBe('ok')
    expect(level(top10(50.04), 'concentration')).toBe('ok')
    expect(level(top10(50.1), 'concentration')).toBe('caution')
    expect(level(top10(80), 'concentration')).toBe('caution')
    expect(level(top10(80.04), 'concentration')).toBe('caution')
    expect(level(top10(80.1), 'concentration')).toBe('danger')
    expect(signal(top10(91), 'concentration').note).toBe('The 10 largest holders have 91.0% of the supply: most of it')
  })

  it("grades the developer's share as shown: caution above 10%, danger above 30%", () => {
    const developer = (value: number) => ({ ...calm, developerSharePercent: value })
    expect(level(developer(10), 'developer')).toBe('ok')
    expect(level(developer(10.04), 'developer')).toBe('ok')
    expect(level(developer(10.1), 'developer')).toBe('caution')
    expect(level(developer(30), 'developer')).toBe('caution')
    expect(level(developer(30.04), 'developer')).toBe('caution')
    expect(level(developer(30.1), 'developer')).toBe('danger')
    expect(signal(developer(45), 'developer').note).toBe('The developer holds 45.0% of the supply: a very large share')
  })

  it('grades the token age: caution under 7 days, danger under 24 hours', () => {
    expect(signal(agedCard(DAY - 60_000), 'age')).toMatchObject({ level: 'danger', value: '23+ hours' })
    expect(signal(agedCard(DAY), 'age')).toMatchObject({ level: 'caution', value: '1+ days' })
    expect(signal(agedCard(7 * DAY - 60_000), 'age')).toMatchObject({ level: 'caution', value: '6+ days' })
    expect(signal(agedCard(7 * DAY), 'age')).toMatchObject({ level: 'ok', value: '7+ days' })
    expect(cardState(riskSignals(agedCard(2 * HOUR)))).toBe('danger')
    expect(signal(agedCard(HOUR / 2), 'age').note).toBe('A very new token: on the market for under 1 hour')
  })

  it('dates the token by the oldest sign of it: a pool or the first week of holders', () => {
    const pools = {
      ...calm,
      holdersSeenBy: null,
      pools: [pool({ createdAt: '2026-12-06T00:00:00Z' }), pool({ createdAt: '2026-11-01T00:00:00Z' })],
    }
    expect(signal(pools, 'age')).toMatchObject({ level: 'ok', value: '35+ days' })
    // Seen 08.12: USDC's largest pools were days old, its holder history starts in October 2024.
    const usdc = { ...pools, pools: [pool({ createdAt: '2026-12-03T05:48:22Z' })] }
    expect(level(usdc, 'age')).toBe('caution')
    expect(signal({ ...usdc, holdersSeenBy: '2024-10-14T00:00:00.000Z' }, 'age')).toMatchObject({
      level: 'ok',
      value: '2+ years',
    })
    // Holders alone date a token whose pools have no dates.
    expect(tokenAgeMs({ ...calm, holdersSeenBy: '2026-12-01T02:02:50.562Z', pools: [] })).toBe(5 * DAY)
  })

  it('skips a date after "as of": the end of this week says nothing about a new token', () => {
    const young = agedCard(5 * HOUR)
    const card = { ...young, holdersSeenBy: '2026-12-07T00:00:00.000Z' }
    expect(signal(card, 'age')).toMatchObject({ level: 'danger', value: '5+ hours' })
    expect(tokenAgeMs({ ...calm, holdersSeenBy: '2026-12-07T00:00:00.000Z', pools: [] })).toBeNull()
    expect(tokenAgeMs({ ...calm, asOf: 'not a time' })).toBeNull()
  })

  it('turns every other missing fact into a caution with a "little data" note, never a zero', () => {
    const empty: TokenCardData = {
      ...calm,
      developerSharePercent: null,
      freezeAuthority: null,
      gtScore: null,
      holders: { count: null, rest: null, top10: null, top11to20: null, top21to40: null },
      holdersSeenBy: null,
      honeypot: null,
      liquidityUsd: null,
      mintAuthority: null,
      pairedLiquidity: null,
      pools: [],
      volume24hUsd: null,
    }
    const signals = riskSignals(empty)
    expect(signals).toHaveLength(8)
    for (const item of signals) {
      expect(item).toMatchObject({ missing: true, value: 'No data' })
      if (item.id === 'honeypot') {
        expect(item.level).toBe('unknown')
      } else {
        expect(item.level).toBe('caution')
        expect(item.note).toMatch(/^Little data: /)
      }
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
      {
        ...calm,
        gtScore: 20,
        developerSharePercent: 45,
        holders: { ...calm.holders, top10: 91 },
        pairedLiquidity: { pools: 1, usd: 500 },
      },
      { ...agedCard(HOUR / 2), honeypot: null, gtScore: null, developerSharePercent: null },
    ]
    const texts = cards.flatMap((card) => {
      const signals = riskSignals(card)
      return [...signals.flatMap((item) => [item.label, item.note, item.value]), ...explainCard(card, signals)]
    })
    texts.push(...Object.values(CARD_STATE_TEXT))
    expect(texts.join(' ')).not.toMatch(/\b(safe|safety|verified|audit\w*|scam)\b/i)
  })
})

describe('how the card lists the signals', () => {
  it('keeps what needs a look open, danger first, then a check without a result; OK folds', () => {
    const card = { ...calm, honeypot: null, freezeAuthority: 'active' as const, gtScore: 55 }
    const rows = signalRows(riskSignals(card))
    expect(rows.open.map((item) => `${item.id}:${item.level}`)).toEqual([
      'freeze:danger',
      'score:caution',
      'honeypot:unknown',
    ])
    expect(rows.folded.map((item) => item.id)).toEqual(['liquidity', 'mint', 'concentration', 'developer', 'age'])
    expect(rows.allOk).toBe(false)
  })

  it('says "all OK" only when every signal is OK, not when a check has no result', () => {
    expect(signalRows(riskSignals(calm))).toMatchObject({ allOk: true, open: [] })
    const unknown = signalRows(riskSignals({ ...calm, honeypot: null }))
    expect(unknown.allOk).toBe(false)
    expect(unknown.open.map((item) => item.id)).toEqual(['honeypot'])
    expect(unknown.folded).toHaveLength(7)
  })
})

describe('explanation (templates, two sentences)', () => {
  it('explains a calm card in two sentences', () => {
    expect(explainCard(calm, riskSignals(calm))).toEqual([
      'Bonk has $1.28M of SOL, USDC and USDT in its pools, $645.7K traded in 24 hours and 1,015,134 holders.',
      'None of the checks below shows a notable risk signal.',
    ])
  })

  it('gives the same liquidity as the signal', () => {
    const young = { ...calm, pairedLiquidity: { pools: 1, usd: 5_300 }, pools: [pool({ liquidityUsd: 9_000 })] }
    const [first] = explainCard(young, riskSignals(young))
    expect(first).toContain('$5.3K of SOL, USDC and USDT in its pools')
    expect(signal(young, 'liquidity').value).toBe('$5.3K')
  })

  it('names the symbol when it differs from the name', () => {
    const card = { ...calm, name: 'Jupiter', symbol: 'JUP' }
    expect(explainCard(card, riskSignals(card))[0]).toMatch(/^Jupiter \(JUP\) has /)
  })

  it('names the strongest measured signal, danger before caution', () => {
    const card = { ...calm, freezeAuthority: 'active' as const, holders: { ...calm.holders, top10: 62.3 } }
    expect(explainCard(card, riskSignals(card))[1]).toBe("The issuer can freeze holders' tokens.")
    const caution = { ...calm, holders: { ...calm.holders, top10: 62.3 } }
    expect(explainCard(caution, riskSignals(caution))[1]).toBe(
      'The 10 largest holders have 62.3% of the supply and can move the price.',
    )
  })

  it('says when data is missing instead of inventing a reason, and leaves out a check without a result', () => {
    const card = { ...calm, developerSharePercent: null, gtScore: null, honeypot: null }
    expect(explainCard(card, riskSignals(card))[1]).toBe(
      'Little data on GT Score and developer share, so read the signals with care.',
    )
  })

  it('says a calm card had a check without a result, rather than keep quiet about it', () => {
    const onlyHoneypot = { ...calm, honeypot: null }
    expect(cardState(riskSignals(onlyHoneypot))).toBe('calm')
    expect(explainCard(onlyHoneypot, riskSignals(onlyHoneypot))[1]).toBe(
      'None of the checks below shows a notable risk signal, but the honeypot check has no result.',
    )
    expect(explainCard(onlyHoneypot, riskSignals(onlyHoneypot, 'uk'), 'uk')[1]).toBe(
      'Жодна з перевірок нижче не показує помітного сигналу ризику, а перевірка на пастку не має результату.',
    )
  })

  it('names a token without a name or symbol in the reader’s language', () => {
    const nameless = { ...calm, name: '', symbol: '' }
    expect(explainCard(nameless, riskSignals(nameless))[0]).toMatch(/^Unnamed token has /)
    expect(explainCard(nameless, riskSignals(nameless, 'uk'), 'uk')[0]).toMatch(/^Токен без назви: /)
  })

  it('prefers a measured signal to missing data', () => {
    const card = { ...calm, developerSharePercent: null, mintAuthority: 'active' as const }
    expect(explainCard(card, riskSignals(card))[1]).toBe('The issuer can still create new tokens.')
  })

  it('leaves out facts it does not have', () => {
    const card = { ...calm, holders: { ...calm.holders, count: null }, pairedLiquidity: null }
    expect(explainCard(card, riskSignals(card))[0]).toBe('Bonk has $645.7K traded in 24 hours.')
    const bare = { ...card, volume24hUsd: null }
    expect(explainCard(bare, riskSignals(bare))[0]).toBe('There is little market data on Bonk yet.')
  })

  it('always gives exactly two sentences', () => {
    const cards: TokenCardData[] = [
      calm,
      agedCard(HOUR),
      agedCard(3 * DAY),
      { ...calm, honeypot: 'yes' },
      { ...calm, liquidityUsd: null },
    ]
    for (const card of cards) {
      for (const lang of ['en', 'uk'] as const) {
        const sentences = explainCard(card, riskSignals(card, lang), lang)
        expect(sentences).toHaveLength(2)
        // One full stop at the end, also after an abbreviation such as "3+ дн.".
        for (const sentence of sentences) expect(sentence).toMatch(/^\S.*[^.]\.$/)
      }
    }
  })
})

describe('Ukrainian words (the same rules)', () => {
  it('gives the same levels in both languages and says "Немає даних" for missing data', () => {
    const card = { ...calm, developerSharePercent: null, freezeAuthority: 'active' as const, honeypot: null }
    const en = riskSignals(card)
    const uk = riskSignals(card, 'uk')
    expect(uk.map((item) => item.level)).toEqual(en.map((item) => item.level))
    expect(signal(card, 'developer', 'uk')).toMatchObject({ missing: true, value: 'Немає даних' })
    expect(signal(card, 'developer', 'uk').note).toMatch(/^Мало даних: /)
    expect(signal(card, 'honeypot', 'uk')).toMatchObject({ level: 'unknown', value: 'Немає даних' })
  })

  it('writes Ukrainian numbers with a decimal comma and a space before the per cent sign', () => {
    expect(formatUsd(645_789, 'uk')).toBe('$645,7 тис.')
    expect(formatPercent(40.78, 'uk')).toBe('40,8 %')
    expect(formatAge(9 * DAY, 'uk')).toBe('9+ дн.')
  })

  it('explains a calm card in two Ukrainian sentences', () => {
    expect(explainCard(calm, riskSignals(calm, 'uk'), 'uk')).toEqual([
      'Bonk: $1,28 млн SOL, USDC і USDT у пулах, $645,7 тис. торгів за добу і 1 015 134 власники.',
      'Жодна з перевірок нижче не показує помітного сигналу ризику.',
    ])
  })

  it('agrees the holder count with its number', () => {
    const holders = (count: number, lang: 'en' | 'uk') => {
      const card = { ...calm, holders: { ...calm.holders, count }, pairedLiquidity: null, volume24hUsd: null }
      return explainCard(card, riskSignals(card, lang), lang)[0]
    }
    expect([1, 21, 3, 12, 111, 5, 1_015_134].map((count) => holders(count, 'uk'))).toEqual([
      'Bonk: 1 власник.',
      'Bonk: 21 власник.',
      'Bonk: 3 власники.',
      'Bonk: 12 власників.',
      'Bonk: 111 власників.',
      'Bonk: 5 власників.',
      'Bonk: 1 015 134 власники.',
    ])
    expect([holders(1, 'en'), holders(2, 'en')]).toEqual(['Bonk has 1 holder.', 'Bonk has 2 holders.'])
  })

  it('names the strongest signal and missing data in Ukrainian', () => {
    const young = agedCard(3 * DAY)
    expect(explainCard(young, riskSignals(young, 'uk'), 'uk')[1]).toBe('Новий токен: на ринку 3+ дн.')
    const card = { ...calm, developerSharePercent: null, honeypot: null }
    expect(explainCard(card, riskSignals(card, 'uk'), 'uk')[1]).toBe(
      'Для частини перевірок мало даних (частка розробника), тож читай сигнали уважно.',
    )
  })

  it('never calls a token safe, verified or audited in Ukrainian either', () => {
    const cards: TokenCardData[] = [
      calm,
      { ...calm, freezeAuthority: 'active', honeypot: 'yes', mintAuthority: 'active' },
      { ...agedCard(HOUR / 2), honeypot: null, gtScore: null, developerSharePercent: null, liquidityUsd: 500 },
    ]
    const texts = cards.flatMap((card) => {
      const signals = riskSignals(card, 'uk')
      return [...signals.flatMap((item) => [item.label, item.note, item.value]), ...explainCard(card, signals, 'uk')]
    })
    texts.push(cardStateText('calm', 'uk'), cardStateText('caution', 'uk'), cardStateText('danger', 'uk'))
    expect(texts.join(' ')).not.toMatch(/безпечн|перевірен|аудит|надійн|скам/i)
  })
})

describe('liquidity: SOL, USDC and USDT against the token', () => {
  it('uses the money side when the answer gives the pools’ composition', () => {
    const card = { ...calm, pairedLiquidity: { pools: 2, usd: 162_800 } }
    expect(liquidityOf(card)).toEqual({ paired: true, usd: 162_800 })
    expect(signal(card, 'liquidity')).toMatchObject({
      level: 'ok',
      note: 'Its pools hold $162.8K of SOL, USDC and USDT',
      value: '$162.8K',
    })
    // The explanation gives the same figure in the same words.
    expect(explainCard(card, riskSignals(card))[0]).toBe(
      'Bonk has $162.8K of SOL, USDC and USDT in its pools, $645.7K traded in 24 hours and 1,015,134 holders.',
    )
  })

  it('sees through a fake token’s inflated pool', () => {
    // MONERO on 08.12: $28.4K of its own side (enough under the old rule), $7,080 of USDC against it.
    const monero = { ...calm, liquidityUsd: 28_422, pairedLiquidity: { pools: 1, usd: 7_080 } }
    // Without the composition its own side is never taken: little data, not "OK".
    expect(signal({ ...monero, pairedLiquidity: null }, 'liquidity')).toMatchObject({ level: 'caution', missing: true })
    expect(signal(monero, 'liquidity')).toMatchObject({ level: 'caution', value: '$7.0K' })
    expect(signal({ ...monero, pairedLiquidity: { pools: 1, usd: 700 } }, 'liquidity').level).toBe('danger')
  })

  it('reads no pool against money as little data, never as zero', () => {
    const card = { ...calm, pairedLiquidity: { pools: 0, usd: 0 } }
    expect(liquidityOf(card)).toEqual({ paired: true, usd: null })
    expect(signal(card, 'liquidity')).toMatchObject({
      level: 'caution',
      missing: true,
      note: 'Little data: none of its largest pools is against SOL, USDC or USDT',
      value: 'No data',
    })
    expect(explainCard(card, riskSignals(card))[0]).toBe('Bonk has $645.7K traded in 24 hours and 1,015,134 holders.')
  })

  it('reads an answer without the pools’ composition as little data, never the token’s own side', () => {
    const card = { ...calm, pairedLiquidity: null }
    expect(liquidityOf(card)).toEqual({ paired: false, usd: null })
    expect(signal(card, 'liquidity')).toMatchObject({ level: 'caution', missing: true, value: 'No data' })
    expect(explainCard(card, riskSignals(card))[0]).toBe('Bonk has $645.7K traded in 24 hours and 1,015,134 holders.')
  })

  it('says the same in Ukrainian', () => {
    const card = { ...calm, pairedLiquidity: { pools: 1, usd: 7_080 } }
    expect(signal(card, 'liquidity', 'uk').note).toBe(
      'У пулах $7,0 тис. SOL, USDC і USDT проти цього токена: одна угода може сильно зрушити ціну',
    )
    expect(explainCard(card, riskSignals(card, 'uk'), 'uk')[0]).toBe(
      'Bonk: $7,0 тис. SOL, USDC і USDT у пулах, $645,7 тис. торгів за добу і 1 015 134 власники.',
    )
    expect(signal({ ...calm, pairedLiquidity: { pools: 0, usd: 0 } }, 'liquidity', 'uk').note).toBe(
      'Мало даних: жоден із найбільших пулів не торгується проти SOL, USDC чи USDT',
    )
  })
})
