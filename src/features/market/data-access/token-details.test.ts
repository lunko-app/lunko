import { describe, expect, it, jest } from '@jest/globals'
import type { TokenPool } from './token-card'
import { holderLabel, lockedShare, poolAddresses, toHoldersPoints, toPoolLocks, toTopHolders } from './token-details'

// The app config needs the Expo manifest; these tests only read data shapes.
jest.mock('@/core/config', () => ({ EDGE_URL: 'http://edge.test', MARKET_EDGE_URL: 'http://edge.test' }))

const attribution = [{ text: 'On-chain data provided by GeckoTerminal', url: 'https://www.geckoterminal.com' }]
const asOf = '2026-12-06T18:11:48.776Z'
// Made-up addresses in the provider's format.
const wallet = (n: number) => `Wa11et${String(n).padStart(2, '1')}${'x'.repeat(34)}`
const POOL_A = 'Poo1AaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaA'
const POOL_B = 'Poo1BbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbB'
const POOL_C = 'Poo1CcccccccccccccccccccccccccccccccccccccccC'

/** A holder exactly as the provider sends it (field names from the live answer on 06.12). */
const holder = (rank: number, label: string | null, percentage: string) => ({
  address: wallet(rank),
  amount: '310021323.445634',
  explorer_url: `https://solscan.io/account/${wallet(rank)}`,
  label,
  percentage,
  rank,
  value: '6157733.22',
})

describe('top holders', () => {
  const answer = {
    asOf,
    attribution,
    data: {
      data: {
        attributes: {
          holders: [
            holder(2, 'Wallet 3', '8.7543'),
            holder(1, null, '31.0041'),
            holder(3, 'LP', '4.1'),
            holder(4, '1', '2.2'),
            holder(5, 'Binance', '1.9'),
          ],
          last_updated_at: '2026-12-06T17:00:00.000Z',
        },
        id: 'solana_token',
        type: 'top_holder',
      },
    },
  }

  it('keeps rank, a kind or a real name and the share, ordered by rank', () => {
    expect(toTopHolders(answer)).toEqual([
      { label: { kind: 'wallet' }, rank: 1, sharePercent: 31.0041 },
      { label: { kind: 'wallet' }, rank: 2, sharePercent: 8.7543 },
      { label: { kind: 'pool' }, rank: 3, sharePercent: 4.1 },
      { label: { kind: 'wallet' }, rank: 4, sharePercent: 2.2 },
      { label: { name: 'Binance' }, rank: 5, sharePercent: 1.9 },
    ])
  })

  it('drops holder addresses, so no screen can show them or match them to a @name', () => {
    const text = JSON.stringify(toTopHolders(answer))
    for (let rank = 1; rank <= 5; rank += 1) expect(text).not.toContain(wallet(rank))
    expect(text).not.toContain('solscan')
  })

  it('never shows an address-like label', () => {
    expect(holderLabel(wallet(9))).toEqual({ kind: 'wallet' })
    expect(holderLabel(`Team ${wallet(9)}`)).toEqual({ kind: 'wallet' })
  })

  // Seeker, 08.12: "Liquidity pool" in English among the holders. Known labels become kinds the
  // screen words in the reader's language; no raw English word reaches the screen.
  it("turns the provider's pool, burn and plain-wallet labels into kinds", () => {
    for (const label of [
      'LP',
      'Liquidity pool',
      'Pool Authority',
      'Raydium Authority V4',
      'Meteora Vault',
      'Pump.fun Bonding Curve',
    ])
      expect(holderLabel(label)).toEqual({ kind: 'pool' })
    for (const label of ['Burn', 'Burned', 'Dead Wallet', 'Incinerator'])
      expect(holderLabel(label)).toEqual({ kind: 'burn' })
    for (const label of [null, '', '1', 'Wallet', 'Wallet 3', 'Team Wallet', 'Dev', 'Treasury 2', 'Hot Wallet'])
      expect(holderLabel(label)).toEqual({ kind: 'wallet' })
  })

  it('keeps an exchange or protocol name without its generic tail', () => {
    expect(holderLabel('Binance Hot Wallet 2')).toEqual({ name: 'Binance' })
    expect(holderLabel('Coinbase Prime Custody')).toEqual({ name: 'Coinbase Prime Custody' })
    expect(holderLabel('Kraken')).toEqual({ name: 'Kraken' })
    const long = holderLabel('A Very Long Exchange Name That Goes On And On')
    expect('name' in long && long.name.length).toBe(32)
    expect('name' in long && long.name.endsWith('…')).toBe(true)
  })

  it('shows at most 40 holders', () => {
    const many = {
      ...answer,
      data: {
        data: { attributes: { holders: Array.from({ length: 45 }, (_, i) => holder(i + 1, null, '0.1')) } },
      },
    }
    expect(toTopHolders(many)).toHaveLength(40)
  })

  it('reads a token without holder data as an empty list', () => {
    expect(toTopHolders({ asOf, attribution, data: { data: [] } })).toEqual([])
  })
})

describe('holder-count chart', () => {
  it('reads [time, count] pairs in time order and skips broken ones', () => {
    const answer = {
      asOf,
      attribution,
      data: {
        data: {
          attributes: {
            token_holders_list: [
              ['2026-04-29T00:00:00.000Z', 52865],
              ['2026-04-28T00:00:00.000Z', 52790],
              ['not a date', 1],
              ['2026-04-30T00:00:00.000Z', null],
            ],
          },
        },
        meta: { token: { name: 'Pippin' } },
      },
    }
    expect(toHoldersPoints(answer)).toEqual([
      { at: Date.parse('2026-04-28T00:00:00.000Z'), count: 52790 },
      { at: Date.parse('2026-04-29T00:00:00.000Z'), count: 52865 },
    ])
  })

  it('reads an empty answer as no points', () => {
    expect(toHoldersPoints({ asOf, attribution, data: { data: { attributes: { token_holders_list: [] } } } })).toEqual(
      [],
    )
    expect(toHoldersPoints({ asOf, attribution, data: { data: [] } })).toEqual([])
  })
})

describe('locked liquidity', () => {
  const answer = {
    asOf,
    attribution,
    data: {
      data: [
        {
          attributes: { address: POOL_A, locked_liquidity_percentage: '99.82', reserve_in_usd: '186442' },
          relationships: { dex: { data: { id: 'meteora', type: 'dex' } } },
          type: 'pool',
        },
        {
          attributes: { address: POOL_B, locked_liquidity_percentage: null, reserve_in_usd: '183643' },
          relationships: { dex: { data: { id: 'zerofi', type: 'dex' } } },
          type: 'pool',
        },
        {
          attributes: { address: POOL_C, locked_liquidity_percentage: '0.0', reserve_in_usd: '61063' },
          relationships: { dex: { data: { id: 'orca', type: 'dex' } } },
          type: 'pool',
        },
      ],
      included: [
        { attributes: { name: 'Meteora' }, id: 'meteora', type: 'dex' },
        { attributes: { name: 'Orca' }, id: 'orca', type: 'dex' },
      ],
    },
  }
  const pool = (address: string | null, liquidityUsd: number | null): TokenPool => ({
    address,
    buys24h: null,
    createdAt: null,
    dex: null,
    money: null,
    liquidityUsd,
    name: 'Pool',
    sells24h: null,
    volume24hUsd: null,
  })

  it('reads the locked share and the exchange name of each pool; null stays null', () => {
    expect(toPoolLocks(answer)).toEqual({
      [POOL_A]: { dexName: 'Meteora', lockedPercent: 99.82 },
      [POOL_B]: { dexName: null, lockedPercent: null },
      [POOL_C]: { dexName: 'Orca', lockedPercent: 0 },
    })
  })

  it('weights the locked share by liquidity over the pools that have lock data', () => {
    const share = lockedShare([pool(POOL_A, 300), pool(POOL_B, 500), pool(POOL_C, 100)], toPoolLocks(answer))
    expect(share.known).toBe(2)
    expect(share.total).toBe(3)
    expect(share.percent).toBeCloseTo((99.82 * 300 + 0 * 100) / 400, 6)
  })

  it('has no share without lock data, never a zero', () => {
    expect(lockedShare([pool(POOL_B, 500)], toPoolLocks(answer))).toEqual({ known: 0, percent: null, total: 1 })
    expect(lockedShare([pool(POOL_A, 300)], undefined)).toEqual({ known: 0, percent: null, total: 1 })
    expect(lockedShare([], undefined)).toEqual({ known: 0, percent: null, total: 0 })
  })

  it('asks for each pool once, in a stable order', () => {
    expect(poolAddresses([pool(POOL_C, 1), pool(null, 2), pool(POOL_A, 3), pool(POOL_C, 4)])).toEqual([POOL_A, POOL_C])
  })
})
