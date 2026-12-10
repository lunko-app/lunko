import { describe, expect, it, jest } from '@jest/globals'
import { address } from '@solana/kit'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'
import { type EdgeAnswer, NoMarketData } from '@/features/market/data-access/market-edge'
import {
  type HoldingPrice,
  holdingPriceFrom,
  isListable,
  looksLikeBait,
  tokenEstimateFrom,
} from '@/features/wallet/data-access/use-token-estimate'
import { usdRateFrom } from '@/features/market/data-access/use-usd-rate'
import {
  holdingsFrom,
  type ParsedTokenAccount,
  readWalletTokens,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from '@/features/wallet/util/wallet-tokens'
import { estimatesOf, listedHoldings, shownAmount } from '@/features/wallet/util/holdings'

// "My money" shows every token the wallet holds (P-03, P-15): USDC and SKR under the token program,
// a bought stock under Token-2022, each with «≈» in the person's currency. SOL keeps its own line and is tested in format-sol.

jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))
// The currency store keeps the person's pick on the phone; jest cannot load its stores, so it reads the phone's country.
jest.mock('@nanostores/react', () => ({ useStore: (store: { get: () => unknown }) => store.get() }))
jest.mock('nanostores', () => ({ atom: (value: unknown) => ({ get: () => value, set: () => undefined }) }))
jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ getString: () => undefined, set: () => undefined }) }))
// babel-jest hoists these mocks above the imports.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { edgeUrl: 'https://edge.test', identityUri: 'https://lunko.app' } } },
}))

const OWNER = address('11111111111111111111111111111111')
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const SKR = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'
/** A tokenized stock: its mint sits under the Token-2022 program. */
const STOCK = 'XsDoVfqeBukxuZHWhdvWHBhgEHjGNst4MLodqsJHzoB'

function account(mint: string, amount: string, decimals: number): ParsedTokenAccount {
  return { account: { data: { parsed: { info: { mint, tokenAmount: { amount, decimals } } } } } }
}

function fakeClient(byProgram: Record<string, ParsedTokenAccount[]>) {
  const asked: string[] = []
  const rpc = {
    getTokenAccountsByOwner: (_owner: unknown, filter: { programId: string }) => {
      asked.push(filter.programId)
      return { send: async () => ({ value: byProgram[filter.programId] ?? [] }) }
    },
  }
  return { asked, client: { rpc } as unknown as SolanaClient }
}

const CG = { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com' }
const GT = { text: 'On-chain data provided by GeckoTerminal', url: 'https://www.geckoterminal.com' }

function tokenAnswer(
  priceUsd: string | null,
  asOf = '2026-12-10T15:00:00.000Z',
  names: { name?: string; symbol?: string } = {},
): EdgeAnswer {
  return { asOf, attribution: [CG, GT], data: { data: { attributes: { ...names, price_usd: priceUsd } } } }
}

/** A token nobody asked for, sent to every wallet with a link for a name. */
const BAIT = 'Bait1111111111111111111111111111111111111111'
const BAIT_NAME = 'Claim $5000 at sol-gift.xyz'

const RATE: EdgeAnswer = {
  asOf: '2026-12-10T14:59:00.000Z',
  attribution: [CG],
  data: { 'usd-coin': { eur: 0.95, uah: 41.5, usd: 1 } },
}
const UAH = usdRateFrom(RATE, 'uah')

describe('every token in My money', () => {
  it('keeps one holding per mint above zero: USDC, SKR and a stock held in two accounts', () => {
    const holdings = holdingsFrom([
      account(USDC, '12500000', 6),
      account(SKR, '0', 6),
      account(SKR, '3000000', 6),
      account(STOCK, '10000000', 8),
      account(STOCK, '5000000', 8),
    ])
    expect(holdings).toEqual([
      { decimals: 6, mint: USDC, units: 12_500_000n },
      { decimals: 6, mint: SKR, units: 3_000_000n },
      { decimals: 8, mint: STOCK, units: 15_000_000n },
    ])
  })

  it('drops a token whose balance is zero', () => {
    expect(holdingsFrom([account(USDC, '0', 6)])).toEqual([])
  })

  it('reads both token programs, so a bought stock under Token-2022 never vanishes', async () => {
    const { asked, client } = fakeClient({
      [TOKEN_PROGRAM]: [account(USDC, '12500000', 6), account(SKR, '3000000', 6)],
      [TOKEN_2022_PROGRAM]: [account(STOCK, '15000000', 8)],
    })
    const holdings = await readWalletTokens(client, OWNER)
    expect(asked.sort()).toEqual([TOKEN_PROGRAM, TOKEN_2022_PROGRAM].sort())
    expect(holdings.map((holding) => holding.mint)).toEqual([USDC, SKR, STOCK])
  })
})

describe('«≈» for any token', () => {
  it("multiplies the dollar price by the dollar in the person's currency", () => {
    const estimate = tokenEstimateFrom(tokenAnswer('250.5'), UAH, 0.15, 'uah')
    expect(estimate?.value).toBeCloseTo(250.5 * 41.5 * 0.15, 6)
    expect(estimate?.currency).toBe('uah')
    const euros = tokenEstimateFrom(tokenAnswer('250.5'), usdRateFrom(RATE, 'eur'), 0.15, 'eur')
    expect(euros?.value).toBeCloseTo(250.5 * 0.95 * 0.15, 6)
    expect(euros?.currency).toBe('eur')
  })

  it('is as old as the older price behind it and names each source once', () => {
    const estimate = tokenEstimateFrom(tokenAnswer('1.0001'), UAH, 12.5, 'uah')
    expect(estimate?.asOf).toBe(RATE.asOf)
    expect(estimate?.attribution).toEqual([CG, GT])
  })

  it('shows nothing without a price, rather than a wrong sum', () => {
    expect(tokenEstimateFrom(tokenAnswer(null), UAH, 1, 'uah')).toBeNull()
    expect(usdRateFrom({ ...RATE, data: { 'usd-coin': { uah: 41.5 } } }, 'uah')).toBeNull()
  })
})

describe('how the tokens read', () => {
  it('cuts an amount to four decimals and never rounds it up', () => {
    expect(shownAmount(12_500_000n, 6, 'en')).toBe('12.5')
    expect(shownAmount(123_456_789n, 9, 'en')).toBe('0.1234')
    expect(shownAmount(12_500_000n, 6, 'uk')).toBe('12,5')
    expect(shownAmount(5n, 8, 'en')).toBe('< 0.0001')
  })

  it("puts the largest sum first and one still waiting for the dollar's rate last", () => {
    const holdings = holdingsFrom([
      account(SKR, '3000000', 6),
      account(STOCK, '15000000', 8),
      account(USDC, '12500000', 6),
    ])
    const { listed } = listedHoldings(holdings, [
      { estimate: null, kind: 'priced' },
      { estimate: { asOf: '', attribution: [], currency: 'uah', value: 1600 }, kind: 'priced' },
      { estimate: { asOf: '', attribution: [], currency: 'uah', value: 520 }, kind: 'priced' },
    ])
    expect(listed.map((row) => row.holding.mint)).toEqual([STOCK, USDC, SKR])
  })
})

describe('a token nobody asked for', () => {
  const holdings = holdingsFrom([
    account(USDC, '12500000', 6),
    account(BAIT, '5000000000', 6),
    account(STOCK, '15000000', 8),
    account(SKR, '3000000', 6),
  ])

  it('is counted, never listed: only tokens Edge prices stand by name', () => {
    const prices: HoldingPrice[] = [
      holdingPriceFrom(holdings[0], tokenAnswer('1'), null, UAH, 'uah'),
      holdingPriceFrom(holdings[1], undefined, new NoMarketData('/market/token/solana/bait'), UAH, 'uah'),
      holdingPriceFrom(holdings[2], tokenAnswer('345'), null, UAH, 'uah'),
      holdingPriceFrom(holdings[3], undefined, null, UAH, 'uah'),
    ]
    const { listed, unpriced } = listedHoldings(holdings, prices)
    expect(listed.map((row) => row.holding.mint)).toEqual([STOCK, USDC])
    expect(unpriced).toBe(1)
    // Its "as of" and sources never count either.
    expect(estimatesOf(prices)[1]).toBeNull()
  })

  it('is not listed with a link or an offer for a name, even when a pool prices it', () => {
    expect(isListable(tokenAnswer('0.0001', undefined, { name: BAIT_NAME, symbol: 'GIFT' }))).toBe(false)
    expect(isListable(tokenAnswer('0.0001', undefined, { name: 'Gift', symbol: 'Visit solgift.io' }))).toBe(false)
    expect(isListable(tokenAnswer('0', undefined, { name: 'Zero', symbol: 'ZERO' }))).toBe(false)
    expect(isListable(tokenAnswer('345', undefined, { name: 'Tesla xStock', symbol: 'TSLAx' }))).toBe(true)
    for (const name of ['USD Coin', 'Seeker', 'SKR', 'Tesla xStock', 'Jupiter', 'Bonk']) {
      expect(looksLikeBait(name)).toBe(false)
    }
  })

  it('waits while Edge does not answer, rather than counting a real token as unpriced', () => {
    expect(holdingPriceFrom(holdings[0], undefined, new Error('offline'), UAH, 'uah')).toEqual({ kind: 'waiting' })
    expect(holdingPriceFrom(holdings[0], undefined, null, null, 'uah')).toEqual({ kind: 'waiting' })
  })
})
