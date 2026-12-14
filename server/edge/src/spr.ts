// Private rings (a shielded pool) for practice money on devnet. The app's native wallet sends
// every request here: Solana RPC and indexer calls get the provider key, which only this
// process knows, and proving keys come from the pinned public key set. Amounts never pass
// through in the clear: the wallet proves on the device and the indexer holds encrypted notes.
//
// Answers pass through byte for byte. The wallet's Rust clients read u64 values (such as
// `rentEpoch` = 2^64 - 1) that a JavaScript JSON round trip would corrupt. A request goes out as
// the very value that was checked, serialised again with every number in its exact source text,
// so a repeated key cannot make the forwarded method differ from the checked one.

import type { ServerResponse } from 'node:http'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import type { ReadableStream as NodeReadableStream } from 'node:stream/web'

import type { Fetch } from './coingecko.ts'
import type { EdgeConfig } from './config.ts'
import { HttpError, readCappedBody, UpstreamError } from './http.ts'
import { chargedCount, validateJsonRpcBody, type JsonRpcRequest } from './rpc.ts'

export type SprCluster = 'devnet'

/** Solana RPC methods the shielded-pool wallet calls. Airdrops exist only on devnet. */
export const SPR_RPC_METHODS: ReadonlySet<string> = new Set([
  'getAccountInfo',
  'getBalance',
  'getBlockHeight',
  'getBlockTime',
  'getEpochInfo',
  'getFeeForMessage',
  'getGenesisHash',
  'getHealth',
  'getLatestBlockhash',
  'getMinimumBalanceForRentExemption',
  'getMultipleAccounts',
  'getProgramAccounts',
  'getSignatureStatuses',
  'getSignaturesForAddress',
  'getSlot',
  'getTransaction',
  'getVersion',
  'isBlockhashValid',
  'requestAirdrop',
  'sendTransaction',
  'simulateTransaction',
])

/** Methods of the pool's indexer API. The wallet posts each to `<indexer>/<method>`. */
export const SPR_INDEXER_METHODS: ReadonlySet<string> = new Set([
  'getEncryptedUtxosByTags',
  'getMerkleProofs',
  'getNonInclusionProofs',
  'getNullifierQueueElements',
  'getShieldedTransactionsByNullifiers',
  'getShieldedTransactionsBySignature',
  'getShieldedTransactionsByTags',
  'getUserRecords',
])

const RPC_TIMEOUT_MS = 15_000
/** Under the wallet's own 30 s bound on an indexer call, so the wallet sees our answer. */
const INDEXER_TIMEOUT_MS = 25_000
/**
 * One ranged part of a proving key (the wallet asks for 8 MiB at a time). The key host must start to
 * answer within `headersMs`, or the phone hears our 504 rather than a cut connection. The bytes then
 * take as long as the phone's connection needs, within this server's own 30 s bound on a request; a
 * download that moves no byte for `stallMs` is cut, on either side.
 */
export interface KeyTimeouts {
  headersMs: number
  stallMs: number
}

const KEY_TIMEOUTS: KeyTimeouts = { headersMs: 10_000, stallMs: 10_000 }
const MAX_ANSWER_BYTES = 32 * 1024 * 1024
const KEY_FILE = /^[a-z0-9_]{1,64}\.zopro$/
const RANGE = /^bytes=(\d{1,12})-(\d{1,12})$/

type Kind = 'rpc' | 'indexer' | 'keys'

export interface SprAnswer {
  status: number
  body: Buffer
}

export function parseSprCluster(value: string | undefined): SprCluster {
  if (value === 'devnet') return value
  throw new HttpError(404, 'unknown_cluster', 'private rings run on devnet only')
}

/** `url` with the provider key as its `api-key` parameter. */
function keyed(url: string, key: string): string {
  const target = new URL(url)
  target.searchParams.set('api-key', key)
  return target.toString()
}

function methodsOf(request: JsonRpcRequest | JsonRpcRequest[]): string[] {
  return (Array.isArray(request) ? request : [request]).map((item) => item.method)
}

export class SprProxy {
  readonly calls: Record<Kind, number> = { rpc: 0, indexer: 0, keys: 0 }
  readonly failures: Record<Kind, number> = { rpc: 0, indexer: 0, keys: 0 }
  private readonly config: EdgeConfig['spr']
  private readonly fetchImpl: Fetch
  private readonly log: (line: string) => void
  private readonly keyTimeouts: KeyTimeouts

  constructor(
    config: EdgeConfig['spr'],
    fetchImpl: Fetch = fetch,
    log: (line: string) => void = () => {},
    keyTimeouts: KeyTimeouts = KEY_TIMEOUTS,
  ) {
    this.config = config
    this.fetchImpl = fetchImpl
    this.log = log
    this.keyTimeouts = keyTimeouts
  }

  get configured(): boolean {
    return Boolean(this.config.heliusApiKey)
  }

  /**
   * Forwards a Solana JSON-RPC request (single or batch) to the pool's RPC. `body` comes from
   * `readJsonBodyExact`, so its numbers keep their exact text. `charge` hears how many requests the
   * checked body holds, and how many of them are reads (`chargedCount`), before anything goes out, and
   * may refuse it by throwing.
   */
  async rpc(
    cluster: SprCluster,
    body: unknown,
    charge: (count: number, reads: number) => void = () => {},
  ): Promise<SprAnswer> {
    const request = validateJsonRpcBody(body, SPR_RPC_METHODS, `${cluster} private rings`)
    const items = Array.isArray(request) ? request : [request]
    charge(items.length, chargedCount(items))
    const key = this.apiKey()
    this.log(`spr ${cluster} rpc ${methodsOf(request).join(',')}`)
    return this.post('rpc', keyed(this.config[cluster].rpcUrl, key), request, key, RPC_TIMEOUT_MS)
  }

  /**
   * Forwards one indexer request; the body's method must be the path's. `charge` hears of it once the
   * body is checked, before it goes out, and may refuse it by throwing.
   */
  async indexer(cluster: SprCluster, method: string, body: unknown, charge: () => void = () => {}): Promise<SprAnswer> {
    if (!SPR_INDEXER_METHODS.has(method)) throw new HttpError(404, 'not_found', 'no such indexer method')
    const request = validateJsonRpcBody(body, SPR_INDEXER_METHODS, `${cluster} private-ring indexer`)
    if (Array.isArray(request) || request.method !== method) {
      throw new HttpError(400, 'method_mismatch', 'the body must hold one request for the method in the path')
    }
    charge()
    const key = this.apiKey()
    this.log(`spr ${cluster} indexer ${method}`)
    const base = this.config[cluster].indexerUrl.replace(/\/+$/, '')
    return this.post('indexer', keyed(`${base}/${method}`, key), request, key, INDEXER_TIMEOUT_MS)
  }

  /**
   * Streams a proving key, or one ranged part of it, from the pinned key set. The keys are
   * public; the wallet checks each against its own pinned digest.
   */
  async provingKey(set: string, file: string, range: string | undefined, res: ServerResponse): Promise<void> {
    if (set !== this.config.provingKeys.set || !KEY_FILE.test(file)) {
      throw new HttpError(404, 'not_found', 'no such proving key')
    }
    const headers: Record<string, string> = { accept: 'application/octet-stream' }
    if (range !== undefined) {
      const match = RANGE.exec(range)
      if (!match || Number(match[1]) > Number(match[2])) {
        throw new HttpError(400, 'invalid_range', 'one range only: bytes=<first>-<last>')
      }
      headers.range = range
    }
    this.calls.keys += 1
    // One timer: first for the key host's answer, then for each pause in the bytes.
    const controller = new AbortController()
    let timer = setTimeout(() => controller.abort(), this.keyTimeouts.headersMs)
    let response: Response
    try {
      response = await this.fetchImpl(`${this.config.provingKeys.origin}/proving-keys/${set}/${file}`, {
        headers,
        signal: controller.signal,
      })
    } catch {
      clearTimeout(timer)
      this.failures.keys += 1
      throw new HttpError(504, 'upstream_timeout', 'the proving-key host did not answer')
    }
    clearTimeout(timer)
    if (response.status !== 200 && response.status !== 206) {
      await response.body?.cancel().catch(() => {})
      this.failures.keys += 1
      if (response.status === 403 || response.status === 404) {
        throw new HttpError(404, 'not_found', 'no such proving key')
      }
      if (response.status === 416) throw new HttpError(416, 'range_not_satisfiable', 'range outside the key')
      throw new UpstreamError(response.status)
    }
    const out: Record<string, string> = {
      'accept-ranges': 'bytes',
      'cache-control': 'no-store',
      'content-type': 'application/octet-stream',
      'referrer-policy': 'no-referrer',
      'x-content-type-options': 'nosniff',
    }
    const length = response.headers.get('content-length')
    if (length) out['content-length'] = length
    const contentRange = response.headers.get('content-range')
    if (contentRange) out['content-range'] = contentRange
    res.writeHead(response.status, out)
    if (!response.body) {
      res.end()
      return
    }
    const stallMs = this.keyTimeouts.stallMs
    const moved = () => {
      clearTimeout(timer)
      timer = setTimeout(() => controller.abort(), stallMs)
    }
    moved()
    const watch = new Transform({
      transform(chunk: Buffer, _encoding, done) {
        moved()
        done(null, chunk)
      },
    })
    try {
      await pipeline(Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>), watch, res)
    } catch {
      this.failures.keys += 1
      throw new HttpError(502, 'upstream_unavailable', 'the proving-key download broke off')
    } finally {
      clearTimeout(timer)
    }
  }

  private apiKey(): string {
    const key = this.config.heliusApiKey
    if (!key) throw new HttpError(503, 'spr_not_configured', 'private rings are not configured on this Edge')
    return key
  }

  private async post(
    kind: Kind,
    url: string,
    request: JsonRpcRequest | JsonRpcRequest[],
    key: string,
    timeoutMs: number,
  ): Promise<SprAnswer> {
    this.calls[kind] += 1
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        body: JSON.stringify(request),
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch {
      this.failures[kind] += 1
      throw new HttpError(504, 'upstream_timeout', `the private-ring ${kind} did not answer`)
    }
    if (response.status === 401 || response.status === 403) {
      this.failures[kind] += 1
      throw new HttpError(502, 'upstream_refused', `the private-ring ${kind} refused the Edge key`)
    }
    if (response.status === 429 || response.status >= 500) {
      this.failures[kind] += 1
      throw new UpstreamError(response.status)
    }
    const declared = Number(response.headers.get('content-length') ?? '0')
    const type = response.headers.get('content-type') ?? ''
    if (declared > MAX_ANSWER_BYTES || !type.toLowerCase().includes('json')) {
      this.failures[kind] += 1
      throw new UpstreamError(response.status)
    }
    let body: Buffer | null
    try {
      body = await readCappedBody(response, MAX_ANSWER_BYTES)
    } catch {
      this.failures[kind] += 1
      throw new HttpError(504, 'upstream_timeout', `the private-ring ${kind} did not answer`)
    }
    // An answer must never carry the key back to the phone, even in an echoed error.
    if (body === null || body.includes(key)) {
      this.failures[kind] += 1
      throw new UpstreamError(response.status)
    }
    return { status: response.status, body }
  }
}
