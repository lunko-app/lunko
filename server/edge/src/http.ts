import type { IncomingMessage, ServerResponse } from 'node:http'

export class HttpError extends Error {
  readonly status: number
  readonly code: string
  /** Extra fields of the error body, such as the rule a name broke. */
  readonly details: Record<string, unknown> | undefined
  /** Extra response headers, such as `retry-after`. */
  readonly headers: Record<string, string> | undefined

  constructor(
    status: number,
    code: string,
    message: string,
    extra: { details?: Record<string, unknown>; headers?: Record<string, string> } = {},
  ) {
    super(message)
    this.status = status
    this.code = code
    this.details = extra.details
    this.headers = extra.headers
  }
}

/**
 * A provider failed or did not answer (status 0). The answer names neither the provider nor its
 * address, status or body: people see "unavailable, try again", and the logs keep route templates.
 */
export class UpstreamError extends HttpError {
  readonly upstreamStatus: number

  constructor(upstreamStatus: number) {
    super(upstreamStatus === 429 ? 503 : 502, 'upstream_unavailable', 'the provider is unavailable; try again later')
    this.upstreamStatus = upstreamStatus
  }
}

const SECURITY_HEADERS = {
  'cache-control': 'no-store',
  'content-type': 'application/json; charset=utf-8',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
} as const

/** The CDN policy of answers whose route allows it; every other answer is `no-store`. */
const sharedCache = new WeakMap<ServerResponse, string>()

/**
 * Lets a successful (200) answer on `res` be kept by the CDN with `cacheControl`. Errors and any other
 * status stay `no-store`.
 */
export function allowSharedCache(res: ServerResponse, cacheControl: string): void {
  sharedCache.set(res, cacheControl)
}

function cacheHeaderOf(res: ServerResponse, status: number): Record<string, string> {
  const policy = status === 200 ? sharedCache.get(res) : undefined
  return policy ? { 'cache-control': policy } : {}
}

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    ...cacheHeaderOf(res, status),
    ...headers,
    'content-length': Buffer.byteLength(payload).toString(),
  })
  res.end(payload)
}

/**
 * Sends a JSON body as bytes, unchanged. For upstream answers that a JavaScript round trip
 * would alter: JSON numbers above 2^53 (such as a u64 `rentEpoch`) lose their exact value.
 */
/** A picture: its type read from its own bytes, nothing in it run or rendered as a page. */
export function sendImage(res: ServerResponse, body: Uint8Array, contentType: string): void {
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    ...cacheHeaderOf(res, 200),
    'content-security-policy': "default-src 'none'; sandbox",
    'content-type': contentType,
    'content-length': body.byteLength.toString(),
  })
  res.end(Buffer.from(body.buffer, body.byteOffset, body.byteLength))
}

export function sendJsonBytes(res: ServerResponse, status: number, body: Buffer): void {
  res.writeHead(status, {
    ...SECURITY_HEADERS,
    ...cacheHeaderOf(res, status),
    'content-length': body.length.toString(),
  })
  res.end(body)
}

export async function readJsonBody(req: IncomingMessage, maxBytes = 64 * 1024): Promise<unknown> {
  const raw = await readBodyBytes(req, maxBytes)
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid_json', 'body is not valid JSON')
  }
}

/** `JSON.rawJSON` and `JSON.isRawJSON` (Node 21 and later): a number kept as its exact source text. */
const exactJson = JSON as unknown as {
  rawJSON: (text: string) => unknown
  isRawJSON: (value: unknown) => value is { rawJSON: string }
}

/** Keeps every number as its exact source text, so that a u64 above 2^53 survives a round trip. */
function keepNumberText(_key: string, value: unknown, context?: { source?: string }): unknown {
  return typeof value === 'number' && typeof context?.source === 'string' ? exactJson.rawJSON(context.source) : value
}

/**
 * JSON whose numbers stay their exact source text: `JSON.stringify` of the value writes them back
 * unchanged, and `numberOf` reads one as a number. Throws on text that is not JSON.
 */
export function parseJsonExact(text: string): unknown {
  return JSON.parse(text, keepNumberText)
}

/** A number of a value read by `parseJsonExact` (or a plain number); NaN for anything else. */
export function numberOf(value: unknown): number {
  if (typeof value === 'number') return value
  return exactJson.isRawJSON(value) ? Number(value.rawJSON) : Number.NaN
}

/** Whether `value` is a number kept as its exact text by `parseJsonExact`. */
export function isExactNumber(value: unknown): value is { rawJSON: string } {
  return exactJson.isRawJSON(value)
}

/**
 * A JSON body for a proxy that checks it and then forwards it: the caller forwards
 * `JSON.stringify` of this very value, so what was checked is what goes out, even when the body
 * repeats a key. Numbers keep their exact text.
 */
export async function readJsonBodyExact(req: IncomingMessage, maxBytes = 64 * 1024): Promise<unknown> {
  const raw = await readBodyBytes(req, maxBytes)
  try {
    return parseJsonExact(raw.toString('utf8'))
  } catch {
    throw new HttpError(400, 'invalid_json', 'body is not valid JSON')
  }
}

export async function readBodyBytes(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const type = req.headers['content-type'] ?? ''
  if (!type.toLowerCase().startsWith('application/json')) {
    throw new HttpError(415, 'unsupported_media_type', 'expected application/json')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    const buffer = chunk as Buffer
    size += buffer.length
    if (size > maxBytes) throw new HttpError(413, 'payload_too_large', `body over ${maxBytes} bytes`)
    chunks.push(buffer)
  }
  return Buffer.concat(chunks)
}

/**
 * The body of an upstream answer, read up to `maxBytes`: null when its declared length or the bytes
 * counted while reading go past it (the rest is not read).
 */
export async function readCappedBody(response: Response, maxBytes: number): Promise<Buffer | null> {
  const declared = Number(response.headers.get('content-length') ?? '')
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  if (!response.body) return Buffer.alloc(0)
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => {})
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks)
}

/**
 * A JSON answer of at most `maxBytes`: `{ value }`, or null when it is longer (the rest is never read),
 * breaks off or is not JSON.
 */
export async function readCappedJson(response: Response, maxBytes: number): Promise<{ value: unknown } | null> {
  let bytes: Buffer | null
  try {
    bytes = await readCappedBody(response, maxBytes)
  } catch {
    return null
  }
  if (bytes === null) return null
  try {
    return { value: JSON.parse(bytes.toString('utf8')) as unknown }
  } catch {
    return null
  }
}

/**
 * The client address, used only for rate limiting in memory and never logged. Behind a hosting
 * proxy every request comes from the proxy, so the address is read from the header the proxy
 * sets (and overwrites when a client sends it); directly reachable, a header would be forgeable.
 */
export function clientIp(req: IncomingMessage, trustProxy = false): string {
  if (trustProxy) {
    const header = req.headers['x-real-ip'] ?? req.headers['x-forwarded-for']
    const value = (Array.isArray(header) ? header[0] : header)?.split(',')[0]?.trim()
    if (value) return value
  }
  return req.socket.remoteAddress ?? 'unknown'
}
