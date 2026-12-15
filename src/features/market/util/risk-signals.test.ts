import { describe, expect, it } from '@jest/globals'
import type { TokenCardData, TokenPool } from '@/features/market/data-access/token-card'
import type { HolderRole, TopHolder } from '@/features/market/data-access/token-details'

import { UI_LANGUAGES } from '@/i18n/languages'

import { formatAge, formatPercent, formatScore, formatUsd } from './format'
import {
  CARD_STATE_TEXT,
  cardFigures,
  cardState,
  cardStateText,
  explainCard,
  holderConcentration,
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
  holderList: null,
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

describe('risk engine (thresholds v0.2)', () => {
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
      // A honeypot check or a developer share without a result is not counted (calibration v0.2).
      if (item.id === 'honeypot' || item.id === 'developer') {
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
  it('keeps what needs a look open, danger first; OK folds; a check without a result leaves the face', () => {
    const card = { ...calm, honeypot: null, freezeAuthority: 'active' as const, gtScore: 55 }
    const rows = signalRows(riskSignals(card))
    expect(rows.open.map((item) => `${item.id}:${item.level}`)).toEqual(['freeze:danger', 'score:caution'])
    expect(rows.unchecked.map((item) => `${item.id}:${item.level}`)).toEqual(['honeypot:unknown'])
    expect(rows.folded.map((item) => item.id)).toEqual(['liquidity', 'mint', 'concentration', 'developer', 'age'])
    expect(rows.allOk).toBe(false)
  })

  it('says "all OK" only when every signal is OK, not when a check has no result', () => {
    expect(signalRows(riskSignals(calm))).toMatchObject({ allOk: true, open: [] })
    const unknown = signalRows(riskSignals({ ...calm, honeypot: null }))
    expect(unknown.allOk).toBe(false)
    expect(unknown.open).toEqual([])
    expect(unknown.unchecked.map((item) => item.id)).toEqual(['honeypot'])
    expect(unknown.folded).toHaveLength(7)
  })
})

describe("the figures on the card's face (less text)", () => {
  it('gives three figures in place of the sentence', () => {
    expect(cardFigures(calm, 'uk').map((figure) => figure.label)).toEqual(['У пулах', 'Торги за добу', 'Власники'])
    expect(cardFigures(calm, 'en')).toEqual([
      { label: 'In pools', value: '$1.28M' },
      { label: 'Traded in 24h', value: '$645.7K' },
      { label: 'Holders', value: '1,015,134' },
    ])
  })

  it.each(UI_LANGUAGES)('%s: no sentence on the face, the GT Score once, the same figures read aloud', (lang) => {
    const figures = cardFigures(calm, lang)
    const signals = riskSignals(calm, lang)
    const readAloud = explainCard(calm, signals, lang).join(' ')
    expect(figures).toHaveLength(3)
    for (const figure of figures) {
      expect(figure.label.trim()).not.toBe('')
      // A short label and a figure, never a sentence: no token name, no GT Score.
      expect(figure.label.length).toBeLessThanOrEqual(24)
      expect(`${figure.label} ${figure.value}`).not.toMatch(/GT Score|Bonk/u)
      expect(readAloud).toContain(figure.value)
    }
    expect(signals.filter((signal) => signal.id === 'score')).toHaveLength(1)
    if (lang !== 'en') {
      expect(figures.map((figure) => figure.label)).not.toEqual(cardFigures(calm, 'en').map((figure) => figure.label))
    }
  })

  it('leaves out a figure the provider does not give', () => {
    const quiet = { ...calm, volume24hUsd: null }
    expect(cardFigures(quiet).map((figure) => figure.label)).toEqual(['In pools', 'Holders'])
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
    expect(explainCard(card, riskSignals(card))[1]).toBe('Little data on GT Score, so read the signals with care.')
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
    expect(signal(card, 'developer', 'uk')).toMatchObject({ level: 'unknown', missing: true, value: 'Немає даних' })
    expect(signal(card, 'developer', 'uk').note).toBe('Даних про частку розробника немає, тож її не враховано')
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
    const card = { ...calm, developerSharePercent: null, gtScore: null, honeypot: null }
    expect(explainCard(card, riskSignals(card, 'uk'), 'uk')[1]).toBe(
      'Для частини перевірок мало даних (GT Score), тож читай сигнали уважно.',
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

// Calibration v0.2 (08.12): the top-10 share counts ordinary holders; a missing developer share is not
// counted; native SOL has no developer row. The four tokens are as Lunko Edge gave them on 08.12.
describe('calibration v0.2 on four tokens of 08.12', () => {
  const ROLES: Record<string, HolderRole> = { b: 'burn', e: 'exchange', i: 'issuer', p: 'pool' }
  /** The largest holders by rank: "30.3479p" is a pool with 30.3479 %, a bare number an ordinary holder. */
  const listed = (spec: string): { asOf: string; holders: TopHolder[] } => ({
    asOf: AS_OF,
    holders: spec.split(' ').map((item, index) => {
      const role = ROLES[item.at(-1) ?? ''] ?? null
      return {
        label: { kind: 'wallet' },
        rank: index + 1,
        role,
        sharePercent: Number(role === null ? item : item.slice(0, -1)),
      }
    }),
  })
  const token = (overrides: Partial<TokenCardData>): TokenCardData => ({
    ...calm,
    developerSharePercent: null,
    honeypot: null,
    ...overrides,
  })
  const usdc = token({
    freezeAuthority: 'active',
    gtScore: 79.22,
    holderList: listed(
      '14.6143 14.0138 1.8164 1.7014 1.4994 1.2363 1.1909 1.1692 1.0070 0.8492 0.8346 0.6454 0.6113 0.5274 0.4784',
    ),
    holders: { ...calm.holders, count: 9_679_053, top10: 39.0979 },
    mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    mintAuthority: 'active',
    name: 'USD Coin',
    pairedLiquidity: { pools: 6, usd: 22_330_000 },
    symbol: 'USDC',
  })
  const sol = token({
    gtScore: 89.61,
    holderList: listed(
      '30.3479p 9.2089 3.6307 3.3758 2.7521 2.6133 2.0490 1.9803 1.7541 1.4902p 1.0028 0.6495p 0.5794 0.4992p 0.4334 0.3397 0.3058p',
    ),
    holders: { ...calm.holders, count: 4_367_773, top10: 59.2263 },
    mint: 'So11111111111111111111111111111111111111112',
    name: 'Wrapped SOL',
    pairedLiquidity: { pools: 5, usd: 3_230_000 },
    symbol: 'SOL',
  })
  const wif = token({
    developerSharePercent: 0,
    gtScore: 84,
    holderList: listed(
      '17.6092 10.9229 4.0047 2.2918 2.2573 1.7238 1.7069 1.5814 1.4010p 1.3679 1.3207 1.3176 1.3157 1.1311 1.0422',
    ),
    holders: { ...calm.holders, count: 264_981, top10: 44.8669 },
    mint: 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm',
    name: 'dogwifhat',
    pairedLiquidity: { pools: 3, usd: 1_720_000 },
    symbol: '$WIF',
  })
  const aaplx = token({
    developerSharePercent: 0,
    freezeAuthority: 'active',
    gtScore: 65.3,
    holderList: listed(
      '78.5376i 6.0688 3.0924 2.2715 0.9034 0.8732 0.8588 0.6673 0.5320 0.5264 0.3736 0.2568 0.2382 0.2011p 0.1842 0.1741 0.1735p',
    ),
    holders: { ...calm.holders, count: 54_859, top10: 94.3314 },
    mint: 'XsbEhLAtcf6HdfpFZ5xEMdqW8nfAvcsP5bdudRLJzJp',
    mintAuthority: 'active',
    name: 'Apple xStock',
    pairedLiquidity: { pools: 3, usd: 422_600 },
    symbol: 'AAPLx',
  })
  const state = (card: TokenCardData) => cardState(riskSignals(card))
  // The pool and holder rules, read on SOL's sample under another mint: native SOL's own card leaves them out.
  const solPools = { ...sol, mint: 'PoolRu1es1111111111111111111111111111111111' }

  it('reads USDC and AAPLx as worth a look, SOL and WIF as calm', () => {
    expect([usdc, aaplx, sol, wif].map(state)).toEqual(['caution', 'caution', 'calm', 'calm'])
    expect(cardStateText(state(usdc), 'uk')).toBe('Деякі сигнали варто перевірити')
    expect(cardStateText(state(sol), 'uk')).toBe('Помітних сигналів ризику немає')
  })

  it('adds up the 10 largest ordinary holders: pools and the issuer are left out, an unlabelled holder stays', () => {
    expect([usdc, solPools, wif, aaplx].map((card) => signal(card, 'concentration').value)).toEqual([
      '39.1%',
      '28.9%',
      '44.8%',
      '16.2%',
    ])
    expect(holderConcentration(sol)).toMatchObject({ ordinary: true })
    expect(holderConcentration(aaplx).excluded).toEqual({
      burned: 0,
      issuer: 78.5376,
      poolsAndExchanges: expect.closeTo(0.3746, 4),
    })
    expect(signal(solPools, 'concentration', 'uk').note).toBe(
      `10 найбільших власників, крім пулів і бірж, мають ${formatPercent(28.9464, 'uk')} усіх токенів`,
    )
    expect(signal(aaplx, 'concentration', 'uk').note).toBe(
      `10 найбільших власників, крім пулів, бірж і емітента, мають ${formatPercent(16.1674, 'uk')} усіх токенів`,
    )
  })

  it("keeps a regulated issuer's issue and freeze rights as a caution that says why", () => {
    for (const card of [usdc, aaplx]) {
      expect(signal(card, 'mint').level).toBe('caution')
      expect(signal(card, 'freeze', 'uk')).toMatchObject({
        level: 'caution',
        note: 'Емітент може заморозити токен. Так працюють регульовані стейблкоїни й токенізовані акції',
      })
    }
  })

  it('shows a missing developer share grey, "No data · Not counted", and leaves the state alone', () => {
    expect(signal(usdc, 'developer')).toMatchObject({ level: 'unknown', missing: true, value: 'No data' })
    expect(state({ ...wif, developerSharePercent: null })).toBe('calm')
  })

  it("gives native SOL none of its pools' signals, only a plain line that it is the network's own coin", () => {
    // Liquidity, the honeypot check, the top 10 and the age describe wrapped SOL's pools and holders, not the coin.
    const poolSignals = ['liquidity', 'honeypot', 'concentration', 'age', 'developer']
    for (const lang of ['en', 'uk'] as const) {
      const shown = riskSignals(sol, lang)
      expect(shown.map((item) => item.id)).toEqual(['score', 'mint', 'freeze', 'native'])
      const text = shown.map((item) => `${item.label} ${item.value} ${item.note}`).join(' ')
      expect(text).not.toMatch(
        /liquidity|largest holders|top 10|on the market|honeypot|ліквідн|найбільших власників|топ-10|на ринку|пастк/i,
      )
    }
    expect(signal(sol, 'native', 'uk')).toMatchObject({
      label: 'Монета мережі',
      level: 'ok',
      note: 'SOL — власна монета мережі Solana, тому торгові пули не описують саму монету',
    })
    expect(state(sol)).toBe('calm')
    // USDC, a stock and any other token keep every signal.
    for (const card of [usdc, aaplx, wif]) {
      expect(riskSignals(card).map((item) => item.id)).toEqual(expect.arrayContaining(poolSignals))
      expect(riskSignals(card).map((item) => item.id)).not.toContain('native')
    }
  })

  it("falls back to the provider's own top-10 share without the list or with a share missing", () => {
    const without = { ...solPools, holderList: null }
    expect(signal(without, 'concentration')).toMatchObject({
      label: 'Top 10, all holders',
      level: 'caution',
      note: 'The 10 largest holders have 59.2% of the supply and can move the price',
      value: '59.2%',
    })
    // The number on the card always says what it counts: every holder here, ordinary holders with the list.
    expect(signal(without, 'concentration', 'uk').label).toBe('Топ-10 усіх власників')
    expect(signal(solPools, 'concentration').label).toBe('Top 10 holders')
    expect(signal(solPools, 'concentration', 'uk').label).toBe('Топ-10 власників')
    const gap = {
      ...sol,
      holderList: { asOf: AS_OF, holders: [{ ...sol.holderList!.holders[1]!, sharePercent: null }] },
    }
    expect(holderConcentration(gap)).toMatchObject({ excluded: null, ordinary: false, top10: 59.2263 })
    expect(holderConcentration({ ...sol, holderList: { asOf: AS_OF, holders: [] } }).ordinary).toBe(false)
  })

  it('leaves burned tokens and exchanges out of the top 10 too', () => {
    const card = token({ holderList: listed('40b 20e 5 4 3 2 1 1 1 1 1 1 1') })
    expect(holderConcentration(card)).toMatchObject({
      excluded: { burned: 40, issuer: 0, poolsAndExchanges: 20 },
      top10: 20,
    })
    expect(signal(card, 'concentration').level).toBe('ok')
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
