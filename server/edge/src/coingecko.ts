// CoinGecko client behind the Edge cache. The key never leaves this process: the app
// calls Edge routes, and Edge adds the key header on the way out.

import { TtlCache } from './cache.ts'
import type { EdgeConfig } from './config.ts'
import { UpstreamError } from './http.ts'

export const ATTRIBUTION = {
  coingecko: { text: 'Data provided by CoinGecko', url: 'https://www.coingecko.com/en/api' },
  geckoterminal: { text: 'On-chain data provided by GeckoTerminal', url: 'https://www.geckoterminal.com' },
} as const

/** Cache lifetimes, kept well inside the provider's 24-hour cache limit. */
export const TTL_MS = {
  global: 5 * 60_000,
  simplePrice: 60_000,
  tokenPrice: 45_000,
  tokenInfo: 10 * 60_000,
  pools: 10 * 60_000,
} as const

const BASE_URL = {
  pro: 'https://pro-api.coingecko.com/api/v3',
  demo: 'https://api.coingecko.com/api/v3',
  public: 'https://api.coingecko.com/api/v3',
} as const

const KEY_HEADER = { pro: 'x-cg-pro-api-key', demo: 'x-cg-demo-api-key' } as const

export interface MarketResult<T> {
  data: T
  /** ISO time the data was fetched from the provider. Shown in the app as "as of". */
  asOf: string
  cache: 'hit' | 'miss'
  attribution: Array<{ text: string; url: string }>
}

export type Fetch = typeof fetch

export class CoinGeckoClient {
  readonly cache = new TtlCache<unknown>()
  upstreamCalls = 0
  private readonly config: EdgeConfig['coingecko']
  private readonly fetchImpl: Fetch

  constructor(config: EdgeConfig['coingecko'], fetchImpl: Fetch = fetch) {
    this.config = config
    this.fetchImpl = fetchImpl
  }

  /** Market-wide numbers for the market colour. */
  global(): Promise<MarketResult<unknown>> {
    return this.request('/global', {}, TTL_MS.global, [ATTRIBUTION.coingecko])
  }

  /** Prices of known coins, e.g. ids=solana,usd-coin vs=usd,uah. */
  simplePrice(ids: string[], vs: string[]): Promise<MarketResult<unknown>> {
    return this.request(
      '/simple/price',
      { ids: ids.join(','), vs_currencies: vs.join(','), include_last_updated_at: 'true' },
      TTL_MS.simplePrice,
      [ATTRIBUTION.coingecko],
    )
  }

  /**
   * On-chain token data on Solana, identified by mint address (never by ticker): price, supply,
   * total liquidity and 24-hour volume, with its largest pools (P-17).
   */
  solanaToken(address: string): Promise<MarketResult<unknown>> {
    return this.request(`/onchain/networks/solana/tokens/${address}`, { include: 'top_pools' }, TTL_MS.tokenInfo, [
      ATTRIBUTION.coingecko,
      ATTRIBUTION.geckoterminal,
    ])
  }

  /** Holders (count and distribution), issuer rights and GT Score of a Solana token (P-17, A-11). */
  solanaTokenInfo(address: string): Promise<MarketResult<unknown>> {
    return this.request(`/onchain/networks/solana/tokens/${address}/info`, {}, TTL_MS.tokenInfo, [
      ATTRIBUTION.coingecko,
      ATTRIBUTION.geckoterminal,
    ])
  }

  private async request(
    path: string,
    query: Record<string, string>,
    ttlMs: number,
    attribution: Array<{ text: string; url: string }>,
  ): Promise<MarketResult<unknown>> {
    const search = new URLSearchParams(Object.entries(query).sort(([a], [b]) => a.localeCompare(b)))
    const key = `${path}?${search.toString()}`
    const cached = await this.cache.get(key, ttlMs, () => this.fetchJson(path, search))
    return {
      data: cached.value,
      asOf: new Date(cached.storedAt).toISOString(),
      cache: cached.hit ? 'hit' : 'miss',
      attribution,
    }
  }

  private async fetchJson(path: string, search: URLSearchParams): Promise<unknown> {
    const { plan, apiKey } = this.config
    const url = `${BASE_URL[plan]}${path}${search.size ? `?${search.toString()}` : ''}`
    const headers: Record<string, string> = { accept: 'application/json' }
    if (plan !== 'public' && apiKey) headers[KEY_HEADER[plan]] = apiKey
    this.upstreamCalls += 1
    const response = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(10_000) })
    if (!response.ok) {
      // Never echo the upstream body: it can quote request headers.
      throw new UpstreamError('market data provider', response.status)
    }
    return response.json()
  }
}

const SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const COIN_ID = /^[a-z0-9-]{1,64}$/
const VS_CURRENCY = /^[a-z]{3,5}$/

export function isSolanaAddress(value: string): boolean {
  return SOLANA_ADDRESS.test(value)
}

export function parseList(value: string | null, pattern: RegExp, max: number): string[] | null {
  if (!value) return null
  const items = [...new Set(value.split(',').map((item) => item.trim().toLowerCase()))].filter(Boolean)
  if (items.length === 0 || items.length > max || !items.every((item) => pattern.test(item))) return null
  return items.sort()
}

export const PATTERNS = { COIN_ID, VS_CURRENCY } as const
