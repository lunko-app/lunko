// Solana JSON-RPC proxy. The app never calls an RPC provider directly: provider URLs may
// carry keys, so they stay here. Only the methods the app needs are forwarded.

import type { EdgeConfig } from './config.ts'
import { HttpError, readCappedBody, UpstreamError } from './http.ts'
import type { Fetch } from './coingecko.ts'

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

/** The largest RPC answer Edge passes on; a larger one answers 502. */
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

export class RpcProxy {
  readonly calls: Record<Cluster, number> = { devnet: 0, mainnet: 0 }
  readonly failures: Record<Cluster, number> = { devnet: 0, mainnet: 0 }
  private readonly urls: EdgeConfig['rpc']
  private readonly fetchImpl: Fetch

  constructor(urls: EdgeConfig['rpc'], fetchImpl: Fetch = fetch) {
    this.urls = urls
    this.fetchImpl = fetchImpl
  }

  /**
   * Forwards a JSON-RPC body (single or batch). What goes out is the very value that was checked,
   * serialised again, so a repeated key cannot make the forwarded method differ from the checked one.
   */
  async forward(cluster: Cluster, body: unknown): Promise<unknown> {
    const request = validateRpcBody(body, cluster)
    this.calls[cluster] += 1
    let response: Response
    try {
      response = await this.fetchImpl(this.urls[cluster], {
        body: JSON.stringify(request),
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        method: 'POST',
        signal: AbortSignal.timeout(15_000),
      })
    } catch {
      this.failures[cluster] += 1
      throw new HttpError(504, 'upstream_timeout', `${cluster} RPC did not answer`)
    }
    if (!response.ok) {
      this.failures[cluster] += 1
      throw new UpstreamError(response.status)
    }
    let bytes: Buffer | null
    try {
      bytes = await readCappedBody(response, MAX_RPC_ANSWER_BYTES)
    } catch {
      this.failures[cluster] += 1
      throw new HttpError(504, 'upstream_timeout', `${cluster} RPC did not answer`)
    }
    if (bytes === null) {
      this.failures[cluster] += 1
      throw answerTooLarge()
    }
    try {
      return JSON.parse(bytes.toString('utf8')) as unknown
    } catch {
      this.failures[cluster] += 1
      throw new UpstreamError(response.status)
    }
  }
}
