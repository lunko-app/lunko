// The webhook body belongs to the messaging server. Google only needs the
// destination. In particular, a topic is a conversation identifier.
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export interface SignalHeaders {
  id: string
  timestamp: string
  signature: string
}

const MAX_DRIFT_SECONDS = 300
const MAX_SIGNAL_BYTES = 4096

/** Standard Webhooks, over the exact bytes received. Never decode or log a topic. */
export function verifySignal(key: Uint8Array, headers: SignalHeaders, raw: Buffer, nowMs: number): boolean {
  const { id, timestamp, signature } = headers
  if (
    key.byteLength !== 32 ||
    !Number.isSafeInteger(nowMs) ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(id) ||
    !/^[0-9]{1,12}$/.test(timestamp) ||
    Math.abs(Math.floor(nowMs / 1000) - Number(timestamp)) > MAX_DRIFT_SECONDS ||
    signature.length > 1024 ||
    !raw.length ||
    raw.length > MAX_SIGNAL_BYTES
  )
    return false

  const expected = createHmac('sha256', key)
    .update(id + '.' + timestamp + '.')
    .update(raw)
    .digest()
  for (const entry of signature.split(' ')) {
    if (!/^v1,[A-Za-z0-9+/]{43}=$/.test(entry)) continue
    const candidate = Buffer.from(entry.slice(3), 'base64')
    if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) return true
  }
  return false
}

/** One collapse group per installation, never one per person or conversation. */
export function emptyWake(token: string) {
  return { message: { token, android: { priority: 'HIGH', collapse_key: 'inbox', ttl: '60s' }, data: {} } }
}

/** What Google answered for one installation. A failure that may pass throws instead. */
export type WakeAnswer = 'sent' | 'gone'

export interface WakeStore {
  /** A registration that still belongs to a signed-in device. */
  verificationKey(route: string): Promise<Uint8Array | null>
  /** A single atomic operation for all instances: validate the current registration
   * and expiry, reject a duplicate, and return the installation token only once. */
  claim(route: string, key: Uint8Array, digest: string, until: Date): Promise<string | null>
  /** Gives back a delivery whose signal failed on the way, so that the sender's next try still wakes the phone. */
  release(digest: string): Promise<void>
  /** Drops a registration whose installation Google no longer knows, unless the phone has renewed it since. */
  forget(route: string, installation: string): Promise<void>
}

export async function relaySignal(
  store: WakeStore,
  route: string,
  headers: SignalHeaders,
  raw: Buffer,
  nowMs: number,
  send: (payload: ReturnType<typeof emptyWake>) => Promise<WakeAnswer | void>,
): Promise<'ignored' | 'sent' | 'gone'> {
  if (!/^[a-f0-9]{64}$/.test(route)) return 'ignored'
  const key = await store.verificationKey(route)
  // Revoked, turned off, expired or forgotten: the sender is to delete its registration (notification-routes.ts).
  if (!key) return 'gone'
  if (!verifySignal(key, headers, raw, nowMs)) return 'ignored'
  // Bind the replay record to this installation. Keep no signature, raw id or body.
  const digest = createHash('sha256')
    .update(route + '.' + headers.id)
    .digest('hex')
  const until = new Date((Number(headers.timestamp) + MAX_DRIFT_SECONDS + 1) * 1000)
  const token = await store.claim(route, key, digest, until)
  if (!token) return 'ignored'
  let answer: WakeAnswer | void
  try {
    answer = await send(emptyWake(token))
  } catch (error) {
    // Google may not have taken it: the same delivery may wake the phone on the next try.
    await store.release(digest).catch(() => undefined)
    throw error
  }
  if (answer !== 'gone') return 'sent'
  // The app was removed or its installation reset: no signal can reach it until the phone registers again.
  await store.forget(route, token)
  return 'gone'
}
