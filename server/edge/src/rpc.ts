// Solana JSON-RPC proxy. The app never calls an RPC provider directly: provider URLs may
// carry keys, so they stay here. Only the methods the app needs are forwarded.
//
// Every call to the provider spends credits, so a payment found is kept in memory as rpc-cache.ts says,
// and a request of one item that is the same as one on its way shares its call, unless it looks for a
// payment. When the provider refuses for its rate limit or its credits (429, 402), light reads go to
// the cluster's public endpoint, within a limit of our own; nothing else does. Answers keep every
// number in its exact text, and no answer passed on is larger than MAX_RPC_ANSWER_BYTES.

import type { EdgeConfig } from './config.ts'
import { HttpError, numberOf, parseJsonExact, readCappedBody, UpstreamError } from './http.ts'
import type { Fetch } from './coingecko.ts'
import { RateLimiter } from './rate-limit.ts'
import {
  DEFAULT_CACHE_LIMITS,
  finalizedSlotIn,
  keepFor,
  keepingOf,
  requestKey,
  RpcAnswerCache,
  type CacheLimits,
} from './rpc-cache.ts'

export type Cluster = 'devnet' | 'mainnet'

const READ_METHODS = [
  'getAccountInfo',
  'getBalance',
  'getBlockHeight',
  'getEpochInfo',
  'getFeeForMessage',
  'getGenesisHash',
  'getLatestBlockhash',
  'getMinimumBalanceForRentExemption',
  'getMultipleAccounts',
  'getSignatureStatuses',
  'getSignaturesForAddress',
  'getSlot',
  'getTokenAccountBalance',
  'getTokenAccountsByOwner',
  'getTokenLargestAccounts',
  'getTokenSupply',
  'getTransaction',
  'getVersion',
  'isBlockhashValid',
  'simulateTransaction',
] as const

/** Methods allowed per cluster. Airdrops exist only on devnet. */
export const ALLOWED_METHODS: Record<Cluster, ReadonlySet<string>> = {
  devnet: new Set([...READ_METHODS, 'sendTransaction', 'requestAirdrop']),
  mainnet: new Set([...READ_METHODS, 'sendTransaction']),
}

const MAX_BATCH = 20

/**
 * The items of a request that count in the limit every Solana provider call shares (src/app.ts): all but
 * a signed transaction, which the read limit alone counts, so reads never hold back a payment.
 */
export function chargedCount(items: readonly JsonRpcRequest[]): number {
  return items.filter((item) => item.method !== 'sendTransaction').length
}

/**
 * The largest RPC answer Edge passes on, whether it comes from the provider or is put together from
 * memory; a larger one answers 502. The platform's own limit on a response is 4.5 MB.
 */
export const MAX_RPC_ANSWER_BYTES = 4 * 1024 * 1024

/** The answer to an upstream answer over its size cap: short, and naming no provider. */
export const answerTooLarge = () => new HttpError(502, 'upstream_too_large', 'the provider answer is too large')

export interface JsonRpcRequest {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: unknown
}

function isRequest(value: unknown): value is JsonRpcRequest {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return item.jsonrpc === '2.0' && typeof item.method === 'string'
}

export function parseCluster(value: string | undefined): Cluster {
  if (value === 'devnet' || value === 'mainnet') return value
  throw new HttpError(404, 'unknown_cluster', 'cluster must be devnet or mainnet')
}

/** How many requests a JSON-RPC body holds: the items of a batch, or one. */
export function requestCount(request: JsonRpcRequest | JsonRpcRequest[]): number {
  return Array.isArray(request) ? request.length : 1
}

/** Validates a JSON-RPC body (single or batch) against an allowlist of methods. */
export function validateJsonRpcBody(
  body: unknown,
  allowed: ReadonlySet<string>,
  where: string,
): JsonRpcRequest | JsonRpcRequest[] {
  const items = Array.isArray(body) ? body : [body]
  if (items.length === 0 || items.length > MAX_BATCH) {
    throw new HttpError(400, 'invalid_batch', `batch must hold 1–${MAX_BATCH} requests`)
  }
  for (const item of items) {
    if (!isRequest(item)) throw new HttpError(400, 'invalid_request', 'not a JSON-RPC 2.0 request')
    if (!allowed.has(item.method)) {
      throw new HttpError(403, 'method_not_allowed', `method ${item.method} is not allowed on ${where}`)
    }
  }
  return body as JsonRpcRequest | JsonRpcRequest[]
}

/** Validates a JSON-RPC body (single or batch) against the cluster's allowlist. */
export function validateRpcBody(body: unknown, cluster: Cluster): JsonRpcRequest | JsonRpcRequest[] {
  return validateJsonRpcBody(body, ALLOWED_METHODS[cluster], cluster)
}

/** Each cluster's public endpoint, free and rate limited: light reads go there while the provider refuses. */
export const PUBLIC_RPC: Readonly<Record<Cluster, string>> = {
  devnet: 'https://api.devnet.solana.com',
  mainnet: 'https://api.mainnet-beta.solana.com',
}

/**
 * Reads the public endpoint answers as well as the provider does. Never a signature's status: the app
 * reads the block height and the status in two requests, and a node that lags or keeps no history
 * would show a payment that landed as missing past its last valid height, as if it was never sent.
 */
export const LIGHT_READS: ReadonlySet<string> = new Set([
  'getAccountInfo',
  'getBalance',
  'getLatestBlockhash',
  'getTokenAccountsByOwner',
])

/** Provider answers that mean "over the rate limit" or "out of credits". */
const REFUSED_FOR_LIMIT: ReadonlySet<number> = new Set([402, 429])

/** After such an answer, light reads go straight to the public endpoint this long. */
export const PROVIDER_REST_MS = 30_000

/**
 * Calls to the public endpoint per instance in 10 seconds. Its published limits are 100 requests per
 * 10 s per address and 40 per 10 s for one method; this stays within both.
 */
export const PUBLIC_CALLS_PER_10S = 40

/** After the public endpoint itself answers 429, it is left alone this long. */
export const PUBLIC_REST_MS = 10_000

const PROVIDER_TIMEOUT_MS = 15_000
const PUBLIC_TIMEOUT_MS = 10_000

/** The finalized slot is read again at most this often, and only when a kept answer needs it. */
export const FINALIZED_SLOT_EVERY_MS = 10_000

/** One JSON-RPC answer: the exact JSON text of its `result` (with the value read) or of its `error`. */
type Answer = { field: 'result'; text: string; value?: unknown } | { field: 'error'; text: string }

interface Deferred<T> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (error: unknown) => void
}

function defer<T>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  // Every request that waits on it sees the failure; none goes unhandled.
  promise.catch(() => undefined)
  return { promise, resolve, reject }
}

/** The answer to one item, with the asker's own id. */
function answerText(id: unknown, answer: Answer): string {
  const idText = id === undefined ? 'null' : (JSON.stringify(id) ?? 'null')
  return `{"jsonrpc":"2.0","id":${idText},"${answer.field}":${answer.text}}`
}

function answerOf(value: unknown): Answer {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const item = value as { result?: unknown; error?: unknown }
    if (item.error !== undefined && item.error !== null) return { field: 'error', text: JSON.stringify(item.error) }
    if ('result' in item) return { field: 'result', text: JSON.stringify(item.result) ?? 'null', value: item.result }
  }
  throw new UpstreamError(502)
}

/** The answers to `count` items sent with the ids 0…count-1, in that order, whatever order they came in. */
function readAnswers(bytes: Buffer, count: number): Answer[] {
  let parsed: unknown
  try {
    parsed = parseJsonExact(bytes.toString('utf8'))
  } catch {
    throw new UpstreamError(502)
  }
  if (!Array.isArray(parsed)) {
    if (count !== 1) throw new UpstreamError(502)
    return [answerOf(parsed)]
  }
  if (count === 1 && parsed.length === 1) return [answerOf(parsed[0])]
  const byId = new Map<number, Answer>()
  for (const element of parsed) {
    const id = numberOf((element as { id?: unknown } | null)?.id)
    if (Number.isInteger(id) && id >= 0 && id < count && !byId.has(id)) byId.set(id, answerOf(element))
  }
  return Array.from({ length: count }, (_, index) => {
    const answer = byId.get(index)
    if (!answer) throw new UpstreamError(502)
    return answer
  })
}

/** Where an answer came from. */
type Via = 'provider' | 'public'

/**
 * One cluster's endpoints: the configured provider, and the public endpoint for light reads while the
 * provider refuses for its limit or its credits. There is no public fallback when the provider is the
 * public endpoint itself.
 */
export class ClusterUpstream {
  /** Calls to the provider, the items in them (the provider bills each item) and the failed calls. */
  calls = 0
  items = 0
  failures = 0
  /** Calls to the public endpoint, its failures, and the calls our own limit refused. */
  publicCalls = 0
  publicFailures = 0
  publicRefused = 0
  private readonly cluster: Cluster
  private readonly provider: string
  private readonly publicUrl: string | null
  private readonly fetchImpl: Fetch
  private readonly now: () => number
  private readonly publicLimit: RateLimiter
  private providerRestsUntil = 0
  private publicRestsUntil = 0

  constructor(cluster: Cluster, provider: string, fetchImpl: Fetch, now: () => number) {
    this.cluster = cluster
    this.provider = provider
    const publicUrl = PUBLIC_RPC[cluster]
    this.publicUrl = provider.replace(/\/+$/, '') === publicUrl ? null : publicUrl
    this.fetchImpl = fetchImpl
    this.now = now
    this.publicLimit = new RateLimiter(PUBLIC_CALLS_PER_10S, 10_000, now)
  }

  /** Sends a JSON-RPC body of `items` requests; `light`: every one of them is a light read. */
  async send(body: string, items: number, light: boolean): Promise<{ bytes: Buffer; via: Via }> {
    if (light && this.now() < this.providerRestsUntil) {
      const bytes = await this.viaPublic(body).catch(() => null)
      if (bytes) return { bytes, via: 'public' }
    }
    try {
      const bytes = await this.viaProvider(body, items)
      this.providerRestsUntil = 0
      return { bytes, via: 'provider' }
    } catch (error) {
      if (!(error instanceof UpstreamError) || !REFUSED_FOR_LIMIT.has(error.upstreamStatus)) throw error
      this.providerRestsUntil = this.now() + PROVIDER_REST_MS
      if (!light) throw error
      const bytes = await this.viaPublic(body).catch(() => null)
      if (bytes) return { bytes, via: 'public' }
      throw error
    }
  }

  /** An answer that came but could not be read counts as a failure of the endpoint that sent it. */
  unreadable(via: Via): void {
    if (via === 'provider') this.failures += 1
    else this.publicFailures += 1
  }

  private async viaProvider(body: string, items: number): Promise<Buffer> {
    this.calls += 1
    this.items += items
    try {
      return await this.post(this.provider, body, PROVIDER_TIMEOUT_MS)
    } catch (error) {
      this.failures += 1
      throw error
    }
  }

  /** The public endpoint's answer; null when it rests or our own limit for it is spent. */
  private async viaPublic(body: string): Promise<Buffer | null> {
    if (this.publicUrl === null || this.now() < this.publicRestsUntil) return null
    if (!this.publicLimit.take(this.cluster)) {
      this.publicRefused += 1
      return null
    }
    this.publicCalls += 1
    try {
      return await this.post(this.publicUrl, body, PUBLIC_TIMEOUT_MS)
    } catch (error) {
      this.publicFailures += 1
      if (error instanceof UpstreamError && error.upstreamStatus === 429) {
        this.publicRestsUntil = this.now() + PUBLIC_REST_MS
      }
      throw error
    }
  }

  private async post(url: string, body: string, timeoutMs: number): Promise<Buffer> {
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        body,
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch {
      throw new HttpError(504, 'upstream_timeout', `${this.cluster} RPC did not answer`)
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {})
      throw new UpstreamError(response.status)
    }
    let bytes: Buffer | null
    try {
      bytes = await readCappedBody(response, MAX_RPC_ANSWER_BYTES)
    } catch {
      throw new HttpError(504, 'upstream_timeout', `${this.cluster} RPC did not answer`)
    }
    if (bytes === null) throw answerTooLarge()
    return bytes
  }
}

/**
 * The newest finalized slot of a cluster as this instance knows it. A transaction found under
 * `confirmed` is final once this slot reaches its own. It is learnt from the answers that pass
 * (finalizedSlotIn), and read in the background, at most every FINALIZED_SLOT_EVERY_MS, only when a kept
 * answer waits for it.
 */
class FinalizedSlot {
  slot = 0
  private readAt = Number.NEGATIVE_INFINITY
  private reading: Promise<void> | null = null
  private readonly upstream: ClusterUpstream
  private readonly now: () => number

  constructor(upstream: ClusterUpstream, now: () => number) {
    this.upstream = upstream
    this.now = now
  }

  /** A slot an answer showed to be finalized. */
  learn(slot: number | null): void {
    if (slot !== null && slot > this.slot) this.slot = slot
  }

  readSoon(): void {
    if (this.reading || this.now() - this.readAt < FINALIZED_SLOT_EVERY_MS) return
    this.readAt = this.now()
    this.reading = this.read()
      .catch(() => undefined)
      .finally(() => {
        this.reading = null
      })
  }

  /** Resolves once the read in progress, if any, is over. */
  async settled(): Promise<void> {
    await this.reading
  }

  private async read(): Promise<void> {
    const { bytes, via } = await this.upstream.send(
      '{"jsonrpc":"2.0","id":0,"method":"getSlot","params":[{"commitment":"finalized"}]}',
      1,
      true,
    )
    let slot = Number.NaN
    try {
      slot = numberOf((parseJsonExact(bytes.toString('utf8')) as { result?: unknown } | null)?.result)
    } catch {
      // Counted below.
    }
    if (!Number.isSafeInteger(slot) || slot < 0) return this.upstream.unreadable(via)
    this.learn(slot)
  }
}

/** One item of a request that goes to the provider, and whoever waits for its answer. */
interface Sent {
  item: JsonRpcRequest
  /** Null when its answer is neither kept nor shared. */
  key: string | null
  answer: Deferred<Answer>
}

export class RpcProxy {
  readonly cache: RpcAnswerCache
  /** Items that joined a call already on its way, and items sent to an endpoint. */
  shared = 0
  sent = 0
  private readonly upstreams: Record<Cluster, ClusterUpstream>
  private readonly finalized: Record<Cluster, FinalizedSlot>
  private readonly inflight = new Map<string, Promise<Answer>>()

  constructor(
    urls: EdgeConfig['rpc'],
    fetchImpl: Fetch = fetch,
    now: () => number = Date.now,
    limits: CacheLimits = DEFAULT_CACHE_LIMITS,
  ) {
    this.cache = new RpcAnswerCache(now, limits)
    this.upstreams = {
      devnet: new ClusterUpstream('devnet', urls.devnet, fetchImpl, now),
      mainnet: new ClusterUpstream('mainnet', urls.mainnet, fetchImpl, now),
    }
    this.finalized = {
      devnet: new FinalizedSlot(this.upstreams.devnet, now),
      mainnet: new FinalizedSlot(this.upstreams.mainnet, now),
    }
  }

  /**
   * Answers a JSON-RPC body (single or batch) as JSON bytes, in the shape it came: kept answers from
   * memory, the rest in one call. What goes out is the very value that was checked, serialised again
   * (with ids of our own), so a repeated key cannot make the forwarded method differ from the checked one.
   * `charge` hears how many items go to the provider (`chargedCount`: not a kept answer, not one joining
   * a call on its way, not a signed transaction), before any goes, and may refuse them all by throwing.
   */
  async forward(cluster: Cluster, body: unknown, charge: (reads: number) => void = () => {}): Promise<Buffer> {
    const request = validateRpcBody(body, cluster)
    const items = Array.isArray(request) ? request : [request]
    // Only a request of one item shares a call: a batch fails as a whole, and would fail whoever joined it.
    const single = items.length === 1
    const finalizedSlot = this.finalized[cluster].slot
    const answers: (Answer | Promise<Answer>)[] = []
    const toSend: Sent[] = []
    let joined = 0
    const sharing: [string, Promise<Answer>][] = []
    for (const item of items) {
      const keeping = keepingOf(item.method)
      if (keeping === 'never' || (keeping === 'share' && !single)) {
        const answer = defer<Answer>()
        toSend.push({ answer, item, key: null })
        answers.push(answer.promise)
        continue
      }
      const key = requestKey(cluster, item.method, item.params)
      if (keeping === 'transaction') {
        const kept = this.cache.lookup(key, finalizedSlot)
        if (kept !== undefined) {
          answers.push({ field: 'result', text: kept })
          continue
        }
        // A transaction kept until its block is finalized: a fresh finalized slot may make it final.
        if (this.cache.waitingSlot(key) !== null) this.finalized[cluster].readSoon()
      } else {
        const pending = this.inflight.get(key)
        if (pending) {
          joined += 1
          answers.push(pending)
          continue
        }
      }
      const answer = defer<Answer>()
      if (keeping === 'share') sharing.push([key, answer.promise])
      toSend.push({ answer, item, key })
      answers.push(answer.promise)
    }
    // Charged before anything is shared or sent, with no wait in between: a refused request leaves no
    // call for others to join, and what it counts is what goes to the provider.
    const reads = chargedCount(toSend.map(({ item }) => item))
    if (reads > 0) charge(reads)
    this.shared += joined
    for (const [key, promise] of sharing) this.inflight.set(key, promise)
    if (toSend.length > 0) await this.send(cluster, toSend)
    const parts = (await Promise.all(answers)).map((answer, index) => answerText(items[index]?.id, answer))
    const bytes = Buffer.from(Array.isArray(request) ? `[${parts.join(',')}]` : (parts[0] ?? ''), 'utf8')
    if (bytes.length > MAX_RPC_ANSWER_BYTES) throw answerTooLarge()
    return bytes
  }

  /** The counters of the full health report: no address, signature or URL. */
  report() {
    const per = <T>(pick: (upstream: ClusterUpstream) => T) => ({
      devnet: pick(this.upstreams.devnet),
      mainnet: pick(this.upstreams.mainnet),
    })
    return {
      calls: per((upstream) => upstream.calls),
      items: per((upstream) => upstream.items),
      failures: per((upstream) => upstream.failures),
      publicEndpoint: per((upstream) => ({
        calls: upstream.publicCalls,
        failures: upstream.publicFailures,
        refused: upstream.publicRefused,
      })),
      cache: {
        entries: this.cache.size,
        bytes: this.cache.bytes,
        hits: this.cache.hits,
        shared: this.shared,
        sent: this.sent,
      },
    }
  }

  /** Resolves once the finalized slots being read in the background are read (for tests and the replay). */
  async settled(): Promise<void> {
    await Promise.all([this.finalized.devnet.settled(), this.finalized.mainnet.settled()])
  }

  /** Sends the items in one call, answers everyone who waits for them, and keeps what may be kept. */
  private async send(cluster: Cluster, toSend: Sent[]): Promise<void> {
    const upstream = this.upstreams[cluster]
    const outgoing = toSend.map(({ item }, id) => ({
      jsonrpc: '2.0',
      id,
      method: item.method,
      ...(item.params === undefined ? {} : { params: item.params }),
    }))
    const light = toSend.every(({ item }) => LIGHT_READS.has(item.method))
    this.sent += toSend.length
    try {
      const { bytes, via } = await upstream.send(
        JSON.stringify(outgoing.length === 1 ? outgoing[0] : outgoing),
        outgoing.length,
        light,
      )
      let answers: Answer[]
      try {
        answers = readAnswers(bytes, toSend.length)
      } catch (error) {
        upstream.unreadable(via)
        throw error
      }
      const finalized = this.finalized[cluster]
      // First what the answers show to be finalized, so that a payment in the same batch is final too.
      toSend.forEach(({ item }, index) => {
        const got = answers[index] as Answer
        if (got.field === 'result') finalized.learn(finalizedSlotIn(item.method, item.params, got.value))
      })
      toSend.forEach(({ answer, item, key }, index) => {
        const got = answers[index] as Answer
        if (key !== null && got.field === 'result') {
          const keep = keepFor(item.method, item.params, got.value, finalized.slot)
          this.cache.store(key, got.text, keep)
          if (keep.finalAtSlot !== null) finalized.readSoon()
        }
        answer.resolve(got.field === 'result' ? { field: 'result', text: got.text } : got)
      })
    } catch (error) {
      for (const { answer } of toSend) answer.reject(error)
      throw error
    } finally {
      for (const { answer, key } of toSend) {
        if (key !== null && this.inflight.get(key) === answer.promise) this.inflight.delete(key)
      }
    }
  }
}
