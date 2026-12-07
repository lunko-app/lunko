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

export function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers, 'content-length': Buffer.byteLength(payload).toString() })
  res.end(payload)
}

/**
 * Sends a JSON body as bytes, unchanged. For upstream answers that a JavaScript round trip
 * would alter: JSON numbers above 2^53 (such as a u64 `rentEpoch`) lose their exact value.
 */
export function sendJsonBytes(res: ServerResponse, status: number, body: Buffer): void {
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-length': body.length.toString() })
  res.end(body)
}

export async function readJsonBody(req: IncomingMessage, maxBytes = 64 * 1024): Promise<unknown> {
  return (await readJsonBodyWithRaw(req, maxBytes)).json
}

/** The parsed body and its exact bytes, for a proxy that validates and forwards it unchanged. */
export async function readJsonBodyWithRaw(
  req: IncomingMessage,
  maxBytes = 64 * 1024,
): Promise<{ json: unknown; raw: Buffer }> {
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
  const raw = Buffer.concat(chunks)
  try {
    return { json: JSON.parse(raw.toString('utf8')), raw }
  } catch {
    throw new HttpError(400, 'invalid_json', 'body is not valid JSON')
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
