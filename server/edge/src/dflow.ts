// Swaps of Solana tokens and tokenized stocks through DFlow. Edge adds the key and the fixed safety
// settings; the transaction comes back unsigned, and the person's wallet signs it. Edge signs nothing,
// holds nothing and keeps no record of who swapped what. A swap is public on Solana, like any
// transfer, and nothing in these answers says otherwise.

import { TtlCache } from './cache.ts'
import type { Fetch } from './coingecko.ts'
import type { EdgeConfig } from './config.ts'
import { HttpError, readCappedJson, UpstreamError } from './http.ts'
import { isWalletAddress } from './solana-identity.ts'

const ENDPOINTS = {
  production: {
    trade: 'https://quote-api.dflow.net',
    submit: 'https://submit.equities-api.dflow.net/submit-transaction',
  },
  developer: {
    trade: 'https://dev-quote-api.dflow.net',
    submit: 'https://submit.dev-equities-api.dflow.net/submit-transaction',
  },
} as const

/** The list of tradable stocks changes rarely. */
export const EQUITIES_TTL_MS = 60 * 60_000
const EQUITIES_MAX_AGE_MS = 24 * 60 * 60_000
/**
 * A mint stays a stock this long after DFlow last listed it: a list that comes back shorter (a stock
 * dropped, or a cut answer) never turns a stock into an ordinary token at once.
 */
export const EQUITY_MINT_KEEP_MS = EQUITIES_MAX_AGE_MS
/** After a failed read of the stock list, DFlow is not asked for it again for this long. */
export const EQUITIES_RETRY_MS = 60_000
const ORDER_TIMEOUT_MS = 15_000
/** The largest answer read: the stock list is far below it, an order with its transaction smaller still. */
const MAX_ANSWER_BYTES = 2 * 1024 * 1024
/** A refusal's code and a submit's signature are a few hundred bytes. */
const MAX_SMALL_ANSWER_BYTES = 64 * 1024

export const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const WSOL_MINT = 'So11111111111111111111111111111111111111112'
/** The watcher's quote: 0.01 SOL, in lamports. */
const PROBE_LAMPORTS = '10000000'

export interface Equity {
  ticker: string
  mint: string
  /** Who issues the token, e.g. `xstocks` or `backpack`. One ticker can have one mint per provider. */
  provider: string
}

/** DFlow's stock list as Edge keeps it. */
interface EquityList {
  /** What the app may show: the entries whose ticker and provider pass the checks for showing. */
  list: Equity[]
  /**
   * Every valid mint in the list, shown or not, and every mint an earlier list of the past day held:
   * what makes an order a stock order.
   */
  mints: ReadonlySet<string>
}

/** The tokenized stock among an order's two mints. */
export interface StockMatch {
  mint: string
  /** Its entry in the list the app is shown; null when the entry fails the checks for showing. */
  shown: Equity | null
}

export interface OrderQuery {
  inputMint: string
  outputMint: string
  /** Input amount in the token's smallest units. */
  amount: string
  userPublicKey: string | null
  slippageBps: 'auto' | number
  transactionVersion: 'v0' | 'v1'
}

export interface OrderAnswer {
  data: Record<string, unknown>
  /** `async`: a stock buy that settles later; track it with the order status. */
  execution: 'sync' | 'async'
  /** Where the signed transaction goes: Edge's submit route or the Solana RPC. */
  submit: 'edge' | 'rpc'
  stock: { ticker: string; provider: string } | null
  asOf: string
}

/** One transaction that filled part or all of an asynchronous order; amounts include fees. */
export interface OrderFill {
  signature: string
  inputMint: string
  inAmount: string
  outputMint: string
  outAmount: string
}

/** One transaction that returned input to the person. */
export interface OrderRevert {
  signature: string
  mint: string
  amount: string
}

export const ORDER_STATUSES = ['pending', 'expired', 'failed', 'open', 'pendingClose', 'closed'] as const

export interface OrderStatus {
  /** The provider's status, or `unknown` for one Edge does not know: nothing is claimed; ask again later. */
  status: (typeof ORDER_STATUSES)[number] | 'unknown'
  /** The provider's totals filled so far, in the smallest units of the input and the output token. */
  inAmount: string | null
  outAmount: string | null
  /** The entries that moved something; empty ones are left out. */
  fills: OrderFill[]
  reverts: OrderRevert[]
  /** What the screen shows: the sum of the fills' output and the sum of the reverts. */
  received: string | null
  returned: string | null
  /**
   * Once the status is final, from the sums: `filled` (the order's whole input), `filled_partly` (part
   * filled, the rest came back), `returned` (nothing filled, all came back) or `mismatch` (the totals,
   * the entries and the order's input do not add up, so nothing is claimed). `null` before that.
   */
  outcome: 'filled' | 'filled_partly' | 'returned' | 'mismatch' | null
}

const CODE = /^[a-z][a-z0-9_]{0,63}$/
const SIGNATURE = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/
/**
 * Submit errors the provider documents as refusals: the request or the transaction is invalid
 * (-32602), its signatures are wrong (-32003), or it was rejected (-32002, with a reason or an
 * expired blockhash). Every other answer leaves the outcome unknown.
 */
const REFUSED_SUBMIT_CODES = new Set<unknown>([-32602, -32003, -32002])
/** The reasons the provider documents for a rejection (-32002); any other is reported as `rejected`. */
const REJECTION_REASONS = new Set<unknown>([
  'quote_expired',
  'quote_unknown',
  'quote_already_used',
  'terms_mismatch',
  'transaction_not_allowed',
  'simulation_failed',
  'declined',
])
const AMOUNT = /^[1-9][0-9]{0,19}$/
/** An amount the provider reports: an integer string in the smallest units, zero allowed. */
const UNITS = /^(0|[1-9][0-9]{0,38})$/

const fields = (body: unknown): Record<string, unknown> =>
  body !== null && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : {}

/**
 * Checks the body of `POST /swap/order`. The wallet address comes in the body, never in a path or a
 * query: those are written to hosting logs next to the client's address.
 */
export function parseOrderRequest(body: unknown): OrderQuery {
  const input = fields(body)
  const { inputMint, outputMint, amount } = input
  const user = input.userPublicKey ?? null
  const slippage = input.slippageBps ?? 'auto'
  const version = input.transactionVersion ?? 'v0'
  const invalid = (message: string) => new HttpError(400, 'invalid_request', message)
  if (!isWalletAddress(inputMint) || !isWalletAddress(outputMint))
    throw invalid('inputMint and outputMint: Solana mints')
  if (inputMint === outputMint) throw invalid('inputMint and outputMint must differ')
  if (typeof amount !== 'string' || !AMOUNT.test(amount))
    throw invalid('amount: a positive integer string in the smallest units')
  if (user !== null && !isWalletAddress(user)) throw invalid('userPublicKey: a Solana address')
  if (slippage !== 'auto' && !(Number.isInteger(slippage) && Number(slippage) >= 1 && Number(slippage) <= 5000)) {
    throw invalid('slippageBps: "auto" or an integer 1–5000')
  }
  if (version !== 'v0' && version !== 'v1') throw invalid('transactionVersion: v0 or v1')
  return {
    inputMint,
    outputMint,
    amount,
    userPublicKey: user,
    slippageBps: slippage as OrderQuery['slippageBps'],
    transactionVersion: version,
  }
}

/** Checks the body of `POST /swap/order-status`: a signature leads to the wallet, so it is never in a query. */
export interface OrderStatusRequest {
  signature: string
  /** The order's mints as the app made it: only entries in them are summed. */
  inputMint: string
  outputMint: string
  /** The order's input in the smallest units: the outcome is decided against it. */
  inAmount: bigint
  lastValidBlockHeight: number | null
}

export function parseOrderStatusRequest(body: unknown): OrderStatusRequest {
  const input = fields(body)
  const { signature, inputMint, outputMint, inAmount } = input
  const height = input.lastValidBlockHeight ?? null
  const invalid = (message: string) => new HttpError(400, 'invalid_request', message)
  if (typeof signature !== 'string' || !SIGNATURE.test(signature)) throw invalid('signature: a transaction signature')
  if (!isWalletAddress(inputMint) || !isWalletAddress(outputMint) || inputMint === outputMint) {
    throw invalid("inputMint and outputMint: the order's two Solana mints")
  }
  if (typeof inAmount !== 'string' || !AMOUNT.test(inAmount)) {
    throw invalid("inAmount: the order's input, an integer string in the smallest units")
  }
  if (height !== null && !(Number.isSafeInteger(height) && Number(height) >= 0)) {
    throw invalid('lastValidBlockHeight: a whole number')
  }
  return { signature, inputMint, outputMint, inAmount: BigInt(inAmount), lastValidBlockHeight: height as number | null }
}

export class DflowClient {
  readonly mode: EdgeConfig['dflow']['mode']
  calls = 0
  failures = 0
  /** Reads of the stock list that failed (also counted in `failures`), and when the last good one came. */
  readonly stockList = { failures: 0, lastGoodAt: null as number | null }
  private readonly apiKey: string | undefined
  private readonly fetchImpl: Fetch
  private readonly now: () => number
  private readonly lists: TtlCache<EquityList>
  /** Every mint DFlow listed in the past day, with when it was last listed. */
  private readonly listedMints = new Map<string, number>()
  /** When a read of the stock list last failed; DFlow is not asked again within EQUITIES_RETRY_MS. */
  private listFailedAt: number | null = null

  constructor(config: EdgeConfig['dflow'], fetchImpl: Fetch = fetch, now: () => number = Date.now) {
    this.mode = config.mode
    this.apiKey = config.apiKey
    this.fetchImpl = fetchImpl
    this.now = now
    this.lists = new TtlCache<EquityList>(4, now, { maxAgeMs: EQUITIES_MAX_AGE_MS })
  }

  /**
   * DFlow's stock list, from cache for an hour; the last good list for up to a day while a new one cannot
   * be read. A failed read is remembered a minute: until then the copy serves, or the read fails at once.
   */
  private cachedStockList() {
    return this.lists.get('equities', EQUITIES_TTL_MS, () => this.readStockList(true), {
      staleForMs: EQUITIES_MAX_AGE_MS,
      canServeStale: (error) => error instanceof UpstreamError,
    })
  }

  /**
   * One read of the stock list from DFlow. Its mints join those listed in the past day, so a stock that
   * drops out of one answer stays a stock for a day. `memo`: within a minute of a failed read, fail at
   * once without asking.
   */
  private async readStockList(memo: boolean): Promise<EquityList> {
    if (memo && this.listFailedAt !== null && this.now() - this.listFailedAt < EQUITIES_RETRY_MS) {
      throw new UpstreamError(0)
    }
    let fresh: EquityList
    try {
      const raw = await this.getJson('/equities', new URLSearchParams())
      try {
        fresh = parseEquities(raw)
      } catch (error) {
        // An answer that holds no list: getJson counted the failures it saw, this one is counted here.
        this.failures += 1
        throw error
      }
    } catch (error) {
      if (error instanceof UpstreamError) {
        this.listFailedAt = this.now()
        this.stockList.failures += 1
      }
      throw error
    }
    const at = this.now()
    this.listFailedAt = null
    this.stockList.lastGoodAt = at
    for (const mint of fresh.mints) this.listedMints.set(mint, at)
    for (const [mint, listedAt] of this.listedMints) {
      if (at - listedAt > EQUITY_MINT_KEEP_MS) this.listedMints.delete(mint)
    }
    return { list: fresh.list, mints: new Set(this.listedMints.keys()) }
  }

  /**
   * For the watcher (src/probe.ts): resolves when the stock list can be read, throws when it cannot. A
   * copy read within its hour counts; past it DFlow is asked, whatever a person's read found a moment ago.
   */
  async probeStocks(): Promise<void> {
    if (this.lists.peek('equities') !== undefined) return
    try {
      this.lists.set('equities', await this.readStockList(false), EQUITIES_TTL_MS)
    } catch (error) {
      if (!(error instanceof UpstreamError)) throw error
      throw new HttpError(502, 'stock_list_unreadable', 'the stock list cannot be read')
    }
  }

  /** Tradable tokenized stocks the app may show, from cache for an hour; the last good list for up to a day. */
  async equities(): Promise<{ list: Equity[]; asOf: string; cache: 'hit' | 'miss'; stale?: true }> {
    const cached = await this.cachedStockList()
    return {
      list: cached.value.list,
      asOf: new Date(cached.storedAt).toISOString(),
      cache: cached.hit ? 'hit' : 'miss',
      ...(cached.stale ? { stale: true as const } : {}),
    }
  }

  /**
   * The tokenized stock among an order's two mints, the one bought first: null for two ordinary tokens,
   * `unknown` while the stock list cannot be read (not even a stale copy). Every valid mint DFlow lists
   * counts, also one whose entry the app is not shown. A stock DFlow lists after Edge's copy was read
   * counts once the copy is renewed, within the hour; one it stops listing still counts for a day.
   */
  async stockOf(query: Pick<OrderQuery, 'inputMint' | 'outputMint'>): Promise<StockMatch | null | 'unknown'> {
    let stocks: EquityList
    try {
      stocks = (await this.cachedStockList()).value
    } catch {
      return 'unknown'
    }
    const mint = [query.outputMint, query.inputMint].find((candidate) => stocks.mints.has(candidate))
    if (mint === undefined) return null
    return { mint, shown: stocks.list.find((item) => item.mint === mint) ?? null }
  }

  /**
   * Price, fees and the unsigned transaction of a swap. Never cached: every quote is fresh. `known` is
   * what `stockOf` already found for this query, so the list is not looked up twice.
   */
  async order(query: OrderQuery, known?: StockMatch | null | 'unknown'): Promise<OrderAnswer> {
    // A swap of two ordinary tokens must not fail because the stock list is unavailable.
    const found = known === undefined ? await this.stockOf(query) : known
    const stock = found === 'unknown' ? null : found
    const search = new URLSearchParams({
      amount: query.amount,
      dynamicComputeUnitLimit: 'true',
      includeJitoSandwichMitigationAccount: 'true',
      inputMint: query.inputMint,
      outputMint: query.outputMint,
      slippageBps: String(query.slippageBps),
      transactionVersion: query.transactionVersion,
    })
    if (query.userPublicKey) search.set('userPublicKey', query.userPublicKey)
    // Stocks are filled by market makers; without RFQ a buy could not settle later (async).
    if (stock) search.set('enableRfq', 'true')
    const data = (await this.getJson('/order', search)) as Record<string, unknown>
    if (!data || typeof data !== 'object' || (data.executionMode !== 'sync' && data.executionMode !== 'async')) {
      throw new UpstreamError(0)
    }
    return {
      data,
      execution: data.executionMode,
      submit: data.submitEndpointRequired === true ? 'edge' : 'rpc',
      // A stock whose entry the app is not shown is still traded as one; the answer just names none.
      stock: stock?.shown ? { ticker: stock.shown.ticker, provider: stock.shown.provider } : null,
      asOf: new Date(this.now()).toISOString(),
    }
  }

  /**
   * Sends a stock transaction the person's wallet signed to the provider's submit endpoint, which
   * adds the market maker's signature. Answers the signature, or `null` when the outcome is unknown.
   */
  async submit(transaction: string): Promise<{ signature: string | null }> {
    this.requireOn()
    this.calls += 1
    let response: Response
    try {
      response = await this.fetchImpl(ENDPOINTS[this.endpoints()].submit, {
        body: JSON.stringify({
          id: 1,
          jsonrpc: '2.0',
          method: 'sendTransaction',
          params: [transaction, { encoding: 'base64' }],
        }),
        headers: this.headers({ 'content-type': 'application/json' }),
        method: 'POST',
        signal: AbortSignal.timeout(ORDER_TIMEOUT_MS),
      })
    } catch {
      this.failures += 1
      return { signature: null }
    }
    // A 5xx can come after the provider passed the transaction on, so its fate is unknown: "try again"
    // could make the wallet sign a second one. A 4xx refuses the HTTP request; Edge reports it as the
    // provider being unavailable.
    if (response.status >= 500) {
      this.failures += 1
      return { signature: null }
    }
    if (!response.ok) {
      this.failures += 1
      throw new UpstreamError(response.status)
    }
    const body = ((await readCappedJson(response, MAX_SMALL_ANSWER_BYTES))?.value ?? null) as {
      result?: unknown
      error?: { code?: unknown; message?: unknown; data?: { reason?: unknown } }
    } | null
    if (typeof body?.result === 'string' && SIGNATURE.test(body.result)) return { signature: body.result }
    const error = body?.error
    // Only an error the provider documents as a refusal says the transaction was not taken. A 200
    // nobody can read, "failed to confirm", an internal error or a code Edge does not know may follow
    // a transaction that is already on its way.
    if (!error || typeof error !== 'object' || !REFUSED_SUBMIT_CODES.has(error.code)) {
      this.failures += 1
      return { signature: null }
    }
    throw new HttpError(422, 'submit_rejected', 'the transaction was not accepted', {
      details: { reason: submitReason(error) },
    })
  }

  /**
   * One quote of a small SOL → USDC swap, without a wallet: no transaction is built and nothing is
   * placed. The watcher (src/probe.ts) reads it to tell whether swaps work; it throws when they do not.
   */
  async probe(): Promise<void> {
    const data = fields(
      await this.getJson(
        '/order',
        new URLSearchParams({
          amount: PROBE_LAMPORTS,
          inputMint: WSOL_MINT,
          outputMint: USDC_MINT,
          slippageBps: 'auto',
        }),
      ),
    )
    const out = data.outAmount
    const quoted = typeof out === 'string' && UNITS.test(out) && out !== '0'
    if ((data.executionMode !== 'sync' && data.executionMode !== 'async') || !quoted) throw new UpstreamError(0)
  }

  /** The state of an asynchronous stock order, with what was filled and what came back. */
  async orderStatus(input: OrderStatusRequest): Promise<OrderStatus> {
    const search = new URLSearchParams({ signature: input.signature })
    if (input.lastValidBlockHeight !== null) search.set('lastValidBlockHeight', String(input.lastValidBlockHeight))
    return parseOrderStatus(await this.getJson('/order-status', search, { notFound: 'no_order' }), input)
  }

  private requireOn(): void {
    if (this.mode === 'off') throw new HttpError(503, 'swap_unavailable', 'swaps are not configured')
  }

  private endpoints(): 'production' | 'developer' {
    return this.mode === 'production' ? 'production' : 'developer'
  }

  private headers(extra: Record<string, string> = {}): Record<string, string> {
    return { accept: 'application/json', ...extra, ...(this.apiKey ? { 'x-api-key': this.apiKey } : {}) }
  }

  private async getJson(path: string, search: URLSearchParams, options: { notFound?: string } = {}): Promise<unknown> {
    this.requireOn()
    this.calls += 1
    const url = `${ENDPOINTS[this.endpoints()].trade}${path}${search.size ? `?${search.toString()}` : ''}`
    let response: Response
    try {
      response = await this.fetchImpl(url, { headers: this.headers(), signal: AbortSignal.timeout(ORDER_TIMEOUT_MS) })
    } catch {
      this.failures += 1
      throw new UpstreamError(0)
    }
    if (response.status === 404 && options.notFound) {
      throw new HttpError(404, options.notFound, 'the provider knows no such order')
    }
    if (response.status === 400) {
      // The provider explains a refusal with a short code; its text never reaches the answer.
      const body = ((await readCappedJson(response, MAX_SMALL_ANSWER_BYTES))?.value ?? null) as {
        code?: unknown
      } | null
      const reason = typeof body?.code === 'string' && CODE.test(body.code) ? body.code : 'rejected'
      throw new HttpError(422, 'order_rejected', 'this order cannot be made', { details: { reason } })
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      this.failures += 1
      throw new UpstreamError(response.status)
    }
    // Past the cap, an answer counts as the provider failing: never read to the end.
    const answer = await readCappedJson(response, MAX_ANSWER_BYTES)
    if (answer === null) {
      this.failures += 1
      throw new UpstreamError(0)
    }
    return answer.value
  }
}

/** The reason of a refusal: one of REFUSED_SUBMIT_CODES, never the provider's text. */
function submitReason(error: { code?: unknown; message?: unknown; data?: { reason?: unknown } }): string {
  if (error.code === -32602) return 'invalid_transaction'
  if (error.code === -32003) return 'invalid_signatures'
  const reason = error.data?.reason
  if (REJECTION_REASONS.has(reason)) return reason as string
  if (typeof error.message === 'string' && /blockhash not found/i.test(error.message)) return 'blockhash_expired'
  return 'rejected'
}

/**
 * The provider's order status, checked field by field. `fills` and `reverts` are absent while empty;
 * Edge always answers both, without the entries that moved nothing. The outcome comes from the sums,
 * never from how many entries there are. A status Edge does not know claims nothing (`unknown`, ask
 * again later); anything else malformed is a provider failure, never a guess about the money.
 */
function parseOrderStatus(
  raw: unknown,
  order: Pick<OrderStatusRequest, 'inputMint' | 'outputMint' | 'inAmount'>,
): OrderStatus {
  const body = fields(raw)
  const status = ORDER_STATUSES.find((known) => known === body.status)
  if (!status) {
    return {
      status: 'unknown',
      inAmount: null,
      outAmount: null,
      fills: [],
      reverts: [],
      received: null,
      returned: null,
      outcome: null,
    }
  }
  const units = (value: unknown): value is string => typeof value === 'string' && UNITS.test(value)
  const signature = (value: unknown): value is string => typeof value === 'string' && SIGNATURE.test(value)
  const list = <T>(value: unknown, item: (entry: Record<string, unknown>) => T | null): T[] => {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) throw new UpstreamError(0)
    return value.map((entry) => {
      const parsed = item(fields(entry))
      if (parsed === null) throw new UpstreamError(0)
      return parsed
    })
  }
  if (!units(body.inAmount) || !units(body.outAmount)) throw new UpstreamError(0)
  const fills = list(body.fills, (fill): OrderFill | null =>
    signature(fill.signature) &&
    isWalletAddress(fill.inputMint) &&
    units(fill.inAmount) &&
    isWalletAddress(fill.outputMint) &&
    units(fill.outAmount)
      ? {
          signature: fill.signature,
          inputMint: fill.inputMint,
          inAmount: fill.inAmount,
          outputMint: fill.outputMint,
          outAmount: fill.outAmount,
        }
      : null,
  )
  const reverts = list(body.reverts, (revert): OrderRevert | null =>
    signature(revert.signature) && isWalletAddress(revert.mint) && units(revert.amount)
      ? { signature: revert.signature, mint: revert.mint, amount: revert.amount }
      : null,
  )
  const moved = fills.filter((fill) => fill.inAmount !== '0' || fill.outAmount !== '0')
  const back = reverts.filter((revert) => revert.amount !== '0')
  // Only entries in the order's own mints are summed: amounts of another token never add up with
  // them, and an entry in another token means the answer is not understood (`mismatch`).
  const own = moved.filter((fill) => fill.inputMint === order.inputMint && fill.outputMint === order.outputMint)
  const ownBack = back.filter((revert) => revert.mint === order.inputMint)
  const sum = (values: string[]) => values.reduce((total, value) => total + BigInt(value), 0n)
  const sums = {
    spent: sum(own.map((fill) => fill.inAmount)),
    received: sum(own.map((fill) => fill.outAmount)),
    returned: sum(ownBack.map((revert) => revert.amount)),
  }
  const agree =
    own.length === moved.length &&
    ownBack.length === back.length &&
    BigInt(body.inAmount) === sums.spent &&
    BigInt(body.outAmount) === sums.received &&
    moved.every((fill) => fill.inAmount !== '0' && fill.outAmount !== '0')
  return {
    status,
    inAmount: body.inAmount,
    outAmount: body.outAmount,
    fills: moved,
    reverts: back,
    received: sums.received.toString(),
    returned: sums.returned.toString(),
    outcome: outcomeOf(status, sums, agree, order.inAmount, moved.length > 0 || back.length > 0),
  }
}

/** What happened to the order's input, from the sums alone; `mismatch` when they do not add up. */
function outcomeOf(
  status: (typeof ORDER_STATUSES)[number],
  sums: { spent: bigint; received: bigint; returned: bigint },
  agree: boolean,
  orderIn: bigint,
  movedAny: boolean,
): OrderStatus['outcome'] {
  // `failed` and `expired` mean the order never ran: anything moved, in any token, contradicts them.
  if (status === 'failed' || status === 'expired') return movedAny ? 'mismatch' : null
  if (status !== 'closed') return null
  // A closed order spent or returned all of its input, and the totals are the sum of the fills.
  if (!agree || sums.spent + sums.returned !== orderIn) return 'mismatch'
  if (sums.spent === 0n) return 'returned'
  return sums.returned === 0n ? 'filled' : 'filled_partly'
}

/**
 * DFlow's stock list: the entries the app may show, and every valid mint. An entry whose ticker or
 * provider fails the checks for showing is not shown, yet its mint is still a stock: recognising a stock
 * never depends on how its entry looks.
 */
function parseEquities(raw: unknown): EquityList {
  if (!Array.isArray(raw)) throw new UpstreamError(0)
  const list: Equity[] = []
  const mints = new Set<string>()
  for (const item of raw) {
    const entry = (item ?? {}) as Record<string, unknown>
    if (!isWalletAddress(entry.mint)) continue
    mints.add(entry.mint)
    if (
      typeof entry.ticker === 'string' &&
      /^[A-Z0-9.\-]{1,16}$/.test(entry.ticker) &&
      typeof entry.provider === 'string' &&
      /^[a-z0-9_-]{1,32}$/.test(entry.provider)
    ) {
      list.push({ ticker: entry.ticker, mint: entry.mint, provider: entry.provider })
    }
  }
  // A list without a single mint is no list: taken for good, it would make every stock an ordinary token
  // for an hour. It fails like an answer nobody can read, so the last good copy serves, or orders wait.
  if (mints.size === 0) throw new UpstreamError(0)
  list.sort((a, b) => a.ticker.localeCompare(b.ticker) || a.provider.localeCompare(b.provider))
  return { list, mints }
}

/** A signed transaction in base64: at most the 4096 bytes of a v1 envelope. */
export function parseSignedTransaction(value: unknown): string {
  if (typeof value !== 'string' || value.length < 88 || value.length > 5464 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new HttpError(400, 'invalid_transaction', 'transaction: a signed transaction in base64')
  }
  return value
}
