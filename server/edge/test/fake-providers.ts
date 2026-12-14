// A stand-in for the market data and swap providers, shared by the Market and swap tests. Every
// answer is made up; the shapes follow the providers' documented responses.

import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

import { getAddressDecoder } from '@solana/addresses'

import { createEdgeApp } from '../src/app.ts'
import { loadConfig, type EdgeConfig } from '../src/config.ts'
import { WSOL_MINT } from '../src/market.ts'
import { REPORT_ENV } from './health-report.ts'

export const CG_KEY = 'CG-test-key-not-real-0000000000'
export const DFLOW_KEY = 'dflow-test-key-not-real-0000000'

/** A valid, made-up Solana address. */
export const address = (seed: number): string => getAddressDecoder().decode(new Uint8Array(32).fill(seed)) as string

export const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
export const BONK = address(11)
export const JUP = address(12)
export const THIN = address(13)
export const NEW_TOKEN = address(14)
/** A real-world asset (tokenized gold) with a Solana mint: in the Solana and the RWA categories. */
export const GOLD = address(15)
export const AAPL = address(21)
export const TSLA = address(22)
export const NVDA = address(23)
/** A stock DFlow lists whose entry fails Edge's checks for showing (its ticker): traded, never shown. */
export const HIDDEN_STOCK = address(24)
export const UNKNOWN = address(30)
export const USER = address(40)
export const SIGNATURE = '4'.repeat(88)
export const MISSING_SIGNATURE = '5'.repeat(88)
/** Order-status answers by signature: filled with part of the input back, all of it back, still open, malformed. */
export const PART_SIGNATURE = '6'.repeat(88)
export const RETURNED_SIGNATURE = '7'.repeat(88)
export const OPEN_SIGNATURE = '8'.repeat(88)
export const BROKEN_SIGNATURE = '9'.repeat(88)
export const EMPTY_CLOSED_SIGNATURE = 'A'.repeat(88)
/** Answers whose sums decide the outcome: entries that moved nothing, a fill short of the input, totals
 * that are not the sum of the fills, a fill with nothing on one side, a status Edge does not know, an
 * expired order that moved something. */
export const ZERO_ENTRIES_SIGNATURE = 'B'.repeat(88)
export const SHORT_FILL_SIGNATURE = 'C'.repeat(88)
export const TOTALS_OFF_SIGNATURE = 'D'.repeat(88)
export const ONE_SIDED_SIGNATURE = 'E'.repeat(88)
export const UNKNOWN_STATUS_SIGNATURE = 'F'.repeat(88)
export const EXPIRED_MOVED_SIGNATURE = 'G'.repeat(88)
/** Entries in a token that is not the order's: a revert of the output, a fill into another token
 * beside the order's own, a failed order that returned another token. */
export const FOREIGN_REVERT_SIGNATURE = 'H'.repeat(88)
export const FOREIGN_FILL_SIGNATURE = 'J'.repeat(88)
export const FAILED_FOREIGN_SIGNATURE = 'K'.repeat(88)
/** A signed transaction as the wallet returns it, in base64. */
export const SIGNED_TX = Buffer.alloc(300, 7).toString('base64')
export const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/

export interface Call {
  url: string
  host: string
  path: string
  headers: Record<string, string>
  body: string | undefined
}

export interface ProviderState {
  /** Status of the stock list; anything but 200 fails it. */
  equitiesStatus: number
  /** A body the stock list answers with instead of the usual one, with status 200. */
  equitiesBody?: unknown
  /** How the stock submit endpoint answers. */
  submit:
    | 'ok'
    | 'invalid_params'
    | 'invalid_signatures'
    | 'blockhash'
    | 'reason'
    | 'other_reason'
    | 'rejected_plain'
    | 'unknown'
    | 'no_code'
    | 'string_code'
    | 'other_code'
    | 'reason_unknown_code'
    | 'internal'
    | 'timeout'
    | 'error_500'
    | 'error_502'
    | 'error_503'
    | 'garbled'
    | 'empty'
    | 'bad_result'
    | 'network'
    | 'rate_limited'
    | 'forbidden'
}

const ROWS = {
  solana: {
    id: 'solana',
    symbol: 'sol',
    name: 'Solana',
    image: 'https://img.example/sol.png',
    current_price: 230,
    market_cap: 120e9,
    market_cap_rank: 5,
    total_volume: 4e9,
    price_change_percentage_24h: 2.5,
  },
  usdc: {
    id: 'usd-coin',
    symbol: 'usdc',
    name: 'USDC',
    image: 'https://img.example/usdc.png',
    current_price: 1,
    market_cap: 70e9,
    market_cap_rank: 7,
    total_volume: 9e9,
    price_change_percentage_24h: 0.01,
  },
  jup: {
    id: 'jupiter-exchange-solana',
    symbol: 'jup',
    name: 'Jupiter',
    image: 'https://img.example/jup.png',
    current_price: 0.9,
    market_cap: 2.7e9,
    market_cap_rank: 60,
    total_volume: 1.2e8,
    price_change_percentage_24h: -4.2,
  },
  aapl: {
    id: 'apple-xstock',
    symbol: 'aaplx',
    name: 'Apple xStock',
    image: 'https://img.example/aapl.png',
    current_price: 250,
    market_cap: 0,
    market_cap_rank: null,
    total_volume: 2e6,
    price_change_percentage_24h: 1.1,
  },
  eth: {
    id: 'ethereum',
    symbol: 'eth',
    name: 'Ethereum',
    image: 'https://img.example/eth.png',
    current_price: 4000,
    market_cap: 480e9,
    market_cap_rank: 2,
    total_volume: 2e10,
    price_change_percentage_24h: 1,
  },
  thin: {
    id: 'thin-coin',
    symbol: 'thin',
    name: 'Thin',
    image: 'https://assets.example/coins/images/missing.png',
    current_price: 0.01,
    market_cap: 1e6,
    market_cap_rank: 3000,
    total_volume: 5e4,
    price_change_percentage_24h: 55,
  },
  gold: {
    id: 'gold-token-test',
    symbol: 'gldx',
    name: 'Gold Token',
    image: 'https://img.example/gold.png',
    current_price: 2650,
    market_cap: 2e9,
    market_cap_rank: 60,
    total_volume: 4e7,
    price_change_percentage_24h: 0.4,
  },
  bonk: {
    id: 'bonk',
    symbol: 'bonk',
    name: 'Bonk',
    image: 'https://img.example/bonk.png',
    current_price: 0.000021,
    market_cap: 1.5e9,
    market_cap_rank: 70,
    total_volume: 3e8,
    price_change_percentage_24h: 12.3,
  },
}

export const EQUITIES = [
  { ticker: 'TSLA', mint: TSLA, provider: 'xstocks' },
  { ticker: 'AAPL', mint: AAPL, provider: 'xstocks' },
  { ticker: 'NVDA', mint: NVDA, provider: 'backpack' },
]

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const token = (mint: string, attributes: Record<string, unknown>) => ({
  id: `solana_${mint}`,
  type: 'token',
  attributes: { address: mint, ...attributes },
})

const pool = (mint: string, attributes: Record<string, unknown>) => ({
  id: `solana_pool_${mint.slice(0, 6)}`,
  type: 'pool',
  attributes,
  relationships: { base_token: { data: { id: `solana_${mint}`, type: 'token' } } },
})

function coingecko(path: string, query: URLSearchParams): Response {
  if (path === '/coins/list') {
    return json(200, [
      { id: 'solana', symbol: 'sol', name: 'Solana', platforms: {} },
      { id: 'bonk', symbol: 'bonk', name: 'Bonk', platforms: { solana: BONK } },
      { id: 'jupiter-exchange-solana', symbol: 'jup', name: 'Jupiter', platforms: { solana: JUP } },
      { id: 'usd-coin', symbol: 'usdc', name: 'USDC', platforms: { ethereum: '0xa0b8', solana: USDC } },
      { id: 'apple-xstock', symbol: 'aaplx', name: 'Apple xStock', platforms: { solana: AAPL } },
      { id: 'ethereum', symbol: 'eth', name: 'Ethereum', platforms: {} },
      { id: 'thin-coin', symbol: 'thin', name: 'Thin', platforms: { solana: THIN } },
      { id: 'gold-token-test', symbol: 'gldx', name: 'Gold Token', platforms: { solana: GOLD } },
    ])
  }
  if (path === '/coins/markets') {
    const category = query.get('category')
    if (category === 'stablecoins') return json(200, [{ id: 'usd-coin' }])
    if (category === 'solana-ecosystem') {
      return json(200, [ROWS.solana, ROWS.usdc, ROWS.jup, ROWS.aapl, ROWS.eth, ROWS.thin, ROWS.gold])
    }
    if (category === 'solana-meme-coins') return json(200, [ROWS.bonk])
    if (category === 'real-world-assets-rwa') return json(200, [ROWS.gold, ROWS.aapl, ROWS.usdc])
    const ids = (query.get('ids') ?? '').split(',')
    return json(
      200,
      Object.values(ROWS).filter((row) => ids.includes(row.id)),
    )
  }
  if (path === '/search/trending') {
    return json(200, {
      coins: [
        {
          item: {
            id: 'bonk',
            name: 'Bonk',
            symbol: 'BONK',
            market_cap_rank: 70,
            thumb: 'https://img.example/bonk-thumb.png',
            large: 'https://img.example/bonk.png',
            data: {
              price: 0.000021,
              price_change_percentage_24h: { usd: 12.3 },
              market_cap: '$1,500,000,000',
              total_volume: '$300,000,000',
            },
          },
        },
        { item: {} },
      ],
    })
  }
  if (path === '/onchain/networks/solana/trending_pools') {
    return json(200, {
      data: [
        pool(WSOL_MINT, { base_token_price_usd: '230.1', volume_usd: { h24: '9000000' } }),
        pool(JUP, {
          base_token_price_usd: '0.91',
          price_change_percentage: { h24: '-3.9' },
          market_cap_usd: '2700000000',
          volume_usd: { h24: '5000000' },
        }),
        pool(USDC, { base_token_price_usd: '1.0', volume_usd: { h24: '8000000' } }),
        pool(NEW_TOKEN, {
          base_token_price_usd: '0.0042',
          price_change_percentage: { h24: '87.5' },
          market_cap_usd: null,
          volume_usd: { h24: '1200000' },
        }),
        pool(JUP, { base_token_price_usd: '0.92', volume_usd: { h24: '100' } }),
      ],
      included: [
        token(WSOL_MINT, { name: 'Wrapped SOL', symbol: 'SOL', image_url: 'https://img.example/sol.png' }),
        token(JUP, { name: 'Jupiter', symbol: 'JUP', image_url: 'https://img.example/jup.png' }),
        token(USDC, { name: 'USD Coin', symbol: 'USDC', image_url: 'https://img.example/usdc.png' }),
        token(NEW_TOKEN, { name: 'New Token', symbol: 'NEW', image_url: 'missing.png' }),
      ],
    })
  }
  if (path === '/search') {
    const text = query.get('query')
    if (text === 'jup') {
      return json(200, { coins: [{ id: 'jupiter-exchange-solana' }, { id: 'Not An Id' }, { id: 'jupiter-perps-lp' }] })
    }
    return json(200, { coins: [] })
  }
  let match = /^\/onchain\/simple\/networks\/solana\/token_price\/(.+)$/.exec(path)
  if (match) {
    const asked = (match[1] ?? '').split(',')
    const pick = (values: Record<string, string>) =>
      Object.fromEntries(Object.entries(values).filter(([mint]) => asked.includes(mint)))
    return json(200, {
      data: {
        id: 'prices',
        type: 'simple_token_price',
        attributes: {
          token_prices: pick({ [TSLA]: '410.5', [AAPL]: '249.9' }),
          market_cap_usd: pick({ [TSLA]: '0' }),
          h24_volume_usd: pick({ [TSLA]: '350000', [AAPL]: '1000' }),
          h24_price_change_percentage: pick({ [TSLA]: '-1.5' }),
        },
      },
    })
  }
  match = /^\/onchain\/networks\/solana\/tokens\/multi\/(.+)$/.exec(path)
  if (match) {
    const asked = (match[1] ?? '').split(',')
    const known = [token(TSLA, { name: 'Tesla xStock', symbol: 'TSLAx', image_url: 'https://img.example/tsla.png' })]
    return json(200, { data: known.filter((entry) => asked.includes(entry.attributes.address)) })
  }
  match = /^\/onchain\/networks\/solana\/tokens\/([^/]+)\/ohlcv\/(minute|hour|day)$/.exec(path)
  if (match) {
    // One answer covers at most half a year: an older page is asked for with `before_timestamp`.
    // The new token has two pages of history; the third page is empty.
    const before = query.get('before_timestamp')
    if (before !== null) {
      const ohlcv_list =
        Number(before) >= 1765005400
          ? [
              [1749000000, 0.5, 0.6, 0.4, 0.55, 300],
              [1748900000, 0.4, 0.5, 0.4, 0.5, 200],
            ]
          : []
      return json(200, { data: { attributes: { ohlcv_list } } })
    }
    // A quiet pool skips the minutes without trades: its last 60 minute candles reach back further than an hour.
    const quietMinute = match[2] === 'minute' && query.get('aggregate') === '1' ? [[1765000000, 2, 2, 2, 2, 5]] : []
    return json(200, {
      data: {
        attributes: {
          ohlcv_list: [
            [1765007200, 1, 2, 0.5, 1.5, 1000],
            [1765006300, 1, 1, 1, 1, 10],
            [1765005400, 'a', 1, 1, 1, 1],
            ...quietMinute,
          ],
        },
      },
    })
  }
  match = /^\/onchain\/networks\/solana\/tokens\/([^/]+)$/.exec(path)
  if (match) {
    if (match[1] !== JUP) return json(404, { errors: [{ status: '404', title: 'Not Found' }] })
    return json(200, {
      data: token(JUP, {
        name: 'Jupiter',
        symbol: 'JUP',
        image_url: 'https://img.example/jup.png',
        price_usd: '0.91',
        market_cap_usd: '2700000000',
        volume_usd: { h24: '5000000' },
      }),
    })
  }
  match = /^\/coins\/([^/]+)\/ohlc$/.exec(path)
  if (match) {
    // The provider's candles: [close time ms, open, high, low, close], newest last; a row it cannot
    // fill comes as null.
    return json(200, [
      [1765007200000, 0.9, 0.95, 0.88, 0.93],
      [1765005400000, 0.91, 0.92, 0.89, 0.9],
      [1765009000000, 0.93, null, 0.92, 0.94],
    ])
  }
  match = /^\/coins\/([^/]+)\/market_chart$/.exec(path)
  if (match) {
    return json(200, {
      prices: [
        [1765000000000, 0.9],
        [1765003600000, 'x'],
        [1765007200000, 0.91],
      ],
      total_volumes: [[1765000000000, 1.2e8]],
      market_caps: [],
    })
  }
  match = /^\/coins\/([^/]+)$/.exec(path)
  if (match) {
    if (match[1] !== 'jupiter-exchange-solana') return json(404, { error: 'coin not found' })
    const money = (usd: number) => ({ usd, eur: usd * 0.9, uah: usd * 41, btc: usd / 100000 })
    return json(200, {
      id: 'jupiter-exchange-solana',
      symbol: 'jup',
      name: 'Jupiter',
      image: { large: 'https://img.example/jup-large.png', small: 'https://img.example/jup-small.png' },
      market_cap_rank: 60,
      categories: ['Solana Ecosystem', 'Decentralized Exchange (DEX)', null],
      description: { en: '<p>Jupiter is the <a href="https://jup.ag">swap</a> aggregator &amp; more.</p>' },
      links: { homepage: ['http://insecure.example', 'https://jup.ag', ''] },
      platforms: { solana: JUP },
      market_data: {
        current_price: money(0.9),
        market_cap: money(2.7e9),
        fully_diluted_valuation: money(6e9),
        total_volume: money(1.2e8),
        high_24h: money(0.95),
        low_24h: money(0.85),
        price_change_percentage_1h_in_currency: { usd: 0.4 },
        price_change_percentage_24h: -4.2,
        price_change_percentage_7d: 3.3,
        price_change_percentage_30d: null,
        price_change_percentage_1y: 120.5,
        circulating_supply: 3.2e9,
        total_supply: 6.8e9,
        max_supply: 1e10,
        ath: { usd: 2 },
        ath_date: { usd: '2024-01-31T15:05:04.000Z' },
        atl: { usd: 0.3 },
        atl_date: { usd: '2024-08-05T06:00:00.000Z' },
        last_updated: '2026-12-07T09:59:00.000Z',
      },
    })
  }
  return json(404, { error: 'unknown path' })
}

function dflowTrade(state: ProviderState, url: URL): Response {
  // The keyless developer endpoint has no stock list (seen live on 2026-12-07: 404 not_found).
  if (url.pathname === '/equities' && url.host === 'dev-quote-api.dflow.net') {
    return json(404, { msg: 'requested path does not exist', code: 'not_found' })
  }
  if (url.pathname === '/equities') {
    if (state.equitiesStatus !== 200) return json(state.equitiesStatus, { msg: 'list unavailable' })
    if (state.equitiesBody !== undefined) return json(200, state.equitiesBody)
    return json(200, [
      ...EQUITIES,
      { ticker: 'lower case', mint: HIDDEN_STOCK, provider: 'xstocks' },
      { ticker: 'META', mint: 'not-a-mint', provider: 'xstocks' },
    ])
  }
  if (url.pathname === '/order') {
    const amount = url.searchParams.get('amount')
    if (amount === '999') return json(400, { msg: 'Route not found between these tokens', code: 'route_not_found' })
    if (amount === '998') return json(400, { msg: 'Something odd', code: 'Not A Code!' })
    if (amount === '500') return json(500, { error: 'internal provider detail' })
    const output = url.searchParams.get('outputMint')
    const stock = EQUITIES.some((equity) => equity.mint === output)
    return json(200, {
      inputMint: url.searchParams.get('inputMint'),
      outputMint: output,
      inAmount: amount,
      outAmount: '1234',
      otherAmountThreshold: '1200',
      executionMode: stock ? 'async' : 'sync',
      submitEndpointRequired: stock,
      transaction: Buffer.alloc(300, 9).toString('base64'),
      lastValidBlockHeight: 350_000_000,
      priceImpactPct: '0.01',
    })
  }
  if (url.pathname === '/order-status') {
    // The documented OrderStatusResponse: `fills` and `reverts` appear only when they have entries.
    const fill = { signature: '2'.repeat(88), inputMint: USDC, inAmount: '600000', outputMint: TSLA, outAmount: '2400' }
    switch (url.searchParams.get('signature')) {
      case MISSING_SIGNATURE:
        return json(404, { msg: 'order not found' })
      case PART_SIGNATURE:
        return json(200, {
          status: 'closed',
          inAmount: '600000',
          outAmount: '2400',
          fills: [fill],
          reverts: [{ signature: '3'.repeat(88), mint: USDC, amount: '400000' }],
        })
      case RETURNED_SIGNATURE:
        return json(200, {
          status: 'closed',
          inAmount: '0',
          outAmount: '0',
          reverts: [{ signature: '3'.repeat(88), mint: USDC, amount: '1000000' }],
        })
      case OPEN_SIGNATURE:
        return json(200, { status: 'open', inAmount: '0', outAmount: '0' })
      case BROKEN_SIGNATURE:
        return json(200, {
          status: 'closed',
          inAmount: '1000000',
          outAmount: '4000',
          fills: [{ qtyIn: '1000000', qtyOut: '4000' }],
        })
      case EMPTY_CLOSED_SIGNATURE:
        return json(200, { status: 'closed', inAmount: '0', outAmount: '0' })
      case ZERO_ENTRIES_SIGNATURE:
        return json(200, {
          status: 'closed',
          inAmount: '1000000',
          outAmount: '4000',
          fills: [
            { ...fill, inAmount: '1000000', outAmount: '4000' },
            { ...fill, signature: '5'.repeat(88), inAmount: '0', outAmount: '0' },
          ],
          reverts: [{ signature: '3'.repeat(88), mint: USDC, amount: '0' }],
        })
      case SHORT_FILL_SIGNATURE:
        return json(200, { status: 'closed', inAmount: '600000', outAmount: '2400', fills: [fill] })
      case TOTALS_OFF_SIGNATURE:
        return json(200, {
          status: 'closed',
          inAmount: '1000000',
          outAmount: '5000',
          fills: [{ ...fill, inAmount: '1000000', outAmount: '4000' }],
        })
      case ONE_SIDED_SIGNATURE:
        return json(200, {
          status: 'closed',
          inAmount: '1000000',
          outAmount: '0',
          fills: [{ ...fill, inAmount: '1000000', outAmount: '0' }],
        })
      case UNKNOWN_STATUS_SIGNATURE:
        return json(200, { status: 'settling', inAmount: '1000000', outAmount: '4000' })
      case EXPIRED_MOVED_SIGNATURE:
        return json(200, {
          status: 'expired',
          inAmount: '1000000',
          outAmount: '4000',
          fills: [{ ...fill, inAmount: '1000000', outAmount: '4000' }],
        })
      case FOREIGN_REVERT_SIGNATURE:
        return json(200, {
          status: 'closed',
          inAmount: '600000',
          outAmount: '2400',
          fills: [fill],
          reverts: [
            { signature: '3'.repeat(88), mint: USDC, amount: '400000' },
            { signature: '6'.repeat(88), mint: TSLA, amount: '2400' },
          ],
        })
      case FOREIGN_FILL_SIGNATURE:
        // The totals are those of the order's own fill: only the token tells the other one apart.
        return json(200, {
          status: 'closed',
          inAmount: '1000000',
          outAmount: '4000',
          fills: [
            { ...fill, inAmount: '1000000', outAmount: '4000' },
            { ...fill, signature: '7'.repeat(88), inAmount: '5', outputMint: JUP, outAmount: '7' },
          ],
        })
      case FAILED_FOREIGN_SIGNATURE:
        return json(200, {
          status: 'failed',
          inAmount: '0',
          outAmount: '0',
          reverts: [{ signature: '3'.repeat(88), mint: TSLA, amount: '5' }],
        })
      default:
        return json(200, {
          status: 'closed',
          inAmount: '1000000',
          outAmount: '4000',
          fills: [{ ...fill, inAmount: '1000000', outAmount: '4000' }],
        })
    }
  }
  return json(404, { msg: 'no route' })
}

function dflowSubmit(state: ProviderState, body: string | undefined): Response {
  const request = JSON.parse(body ?? '{}') as { id?: number }
  const error = (code: number, message: string, data?: unknown) =>
    json(200, { jsonrpc: '2.0', id: request.id, error: { code, message, ...(data ? { data } : {}) } })
  switch (state.submit) {
    case 'ok':
      return json(200, { jsonrpc: '2.0', id: request.id, result: SIGNATURE })
    case 'invalid_params':
      return error(-32602, 'Invalid params: could not decode the transaction')
    case 'invalid_signatures':
      return error(-32003, 'Transaction signature verification failure')
    case 'blockhash':
      return error(-32002, 'Transaction simulation failed: Blockhash not found')
    case 'reason':
      return error(-32002, 'Provider wording', { reason: 'quote_expired' })
    case 'other_reason':
      return error(-32002, 'Provider wording', { reason: 'market_closed' })
    case 'rejected_plain':
      return error(-32002, 'Provider wording')
    case 'unknown':
      return error(-32000, 'Failed to confirm transaction')
    case 'no_code':
      return json(200, { jsonrpc: '2.0', id: request.id, error: { message: 'Provider wording' } })
    case 'string_code':
      return json(200, { jsonrpc: '2.0', id: request.id, error: { code: '-32002', message: 'Provider wording' } })
    case 'other_code':
      return error(-32005, 'Node is unhealthy')
    case 'reason_unknown_code':
      return error(-32000, 'Provider wording', { reason: 'declined' })
    case 'internal':
      return error(-32603, 'Internal error')
    case 'timeout':
      return json(504, { message: 'gateway timeout' })
    case 'error_500':
      return json(500, { message: 'internal server error' })
    case 'error_502':
      return new Response('<html>bad gateway</html>', { status: 502, headers: { 'content-type': 'text/html' } })
    case 'error_503':
      return json(503, { message: 'service unavailable' })
    case 'garbled':
      return new Response('<html>accepted</html>', { status: 200, headers: { 'content-type': 'text/html' } })
    case 'empty':
      return json(200, { jsonrpc: '2.0', id: request.id })
    case 'bad_result':
      return json(200, { jsonrpc: '2.0', id: request.id, result: 'not a signature' })
    case 'network':
      throw new TypeError('fetch failed')
    case 'rate_limited':
      return json(429, { message: 'too many requests' })
    case 'forbidden':
      return json(403, { message: 'forbidden' })
  }
}

export function fakeFetch(state: ProviderState, calls: Call[]): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    const body = typeof init?.body === 'string' ? init.body : undefined
    calls.push({
      url: url.toString(),
      host: url.host,
      path: url.pathname,
      headers: (init?.headers ?? {}) as Record<string, string>,
      body,
    })
    if (url.host === 'pro-api.coingecko.com') return coingecko(url.pathname.replace(/^\/api\/v3/, ''), url.searchParams)
    if (url.host === 'quote-api.dflow.net' || url.host === 'dev-quote-api.dflow.net') return dflowTrade(state, url)
    if (url.host === 'submit.equities-api.dflow.net' || url.host === 'submit.dev-equities-api.dflow.net') {
      return dflowSubmit(state, body)
    }
    throw new TypeError(`unexpected host ${url.host}`)
  }) as typeof fetch
}

export async function startEdge(
  env: Record<string, string> = {},
  options: { config?: (config: EdgeConfig) => EdgeConfig } = {},
) {
  let clock = Date.parse('2026-12-07T10:00:00.000Z')
  const calls: Call[] = []
  const logs: string[] = []
  const state: ProviderState = { equitiesStatus: 200, submit: 'ok' }
  const loaded = loadConfig({
    COINGECKO_API_KEY: CG_KEY,
    COINGECKO_PLAN: 'pro',
    DFLOW_API_KEY: DFLOW_KEY,
    RATE_LIMIT_PER_MINUTE: '1000',
    // Requests from this machine carry no country: take them to come from an allowed one (src/geo.ts).
    ...(env.NODE_ENV === 'production' ? {} : { DEV_COUNTRY: 'DE' }),
    ...REPORT_ENV,
    ...env,
  })
  const config = options.config ? options.config(loaded) : loaded
  const app = createEdgeApp(config, {
    fetchImpl: fakeFetch(state, calls),
    log: (line) => logs.push(line),
    now: () => clock,
  })
  const server: Server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    base,
    calls,
    logs,
    state,
    server,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

export type Edge = Awaited<ReturnType<typeof startEdge>>

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function getJson(
  edge: Edge,
  path: string,
  init?: RequestInit,
): Promise<{ status: number; body: any; text: string }> {
  const response = await fetch(`${edge.base}${path}`, init)
  const text = await response.text()
  return { status: response.status, body: text ? JSON.parse(text) : null, text }
}

export const attribution = (body: { attribution: Array<{ text: string }> }) => body.attribution.map((line) => line.text)
