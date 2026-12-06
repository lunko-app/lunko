import { requireOptionalNativeModule } from 'expo'

// Private rings for practice money. Amounts are in lamports; addresses are base58 Solana accounts.

export type Registration = 'notRegistered' | 'registered' | 'conflict'

export type RingsCommand =
  | { cmd: 'newKey' }
  | { cmd: 'open'; account: string; seed: string; edge: string; keyDir: string }
  | { cmd: 'status'; account: string }
  | { cmd: 'airdrop'; account: string; lamports: number }
  | { cmd: 'register'; account: string }
  | { cmd: 'deposit'; account: string; lamports: number }
  | { cmd: 'send'; account: string; to: string; lamports: number }
  | { cmd: 'transferPublic'; account: string; to: string; lamports: number }
  | { cmd: 'balances'; account: string }
  | { cmd: 'activity'; account: string }
  | { cmd: 'prefetch'; account: string }
  | { cmd: 'close'; account: string }

export interface PrivateBalance {
  mint: string | null
  lamports: number
  notes: number
  reserved: number
}

export interface ActivityRow {
  kind: 'Deposit' | 'Received' | 'Sent' | 'Withdrawal' | 'SelfTransfer'
  mint: string | null
  lamports: number
  signature: string
  slot: number
  blockTime: number | null
  recipients: string[]
}

export interface RingsResults {
  newKey: { owner: string; seed: string }
  open: { owner: string; shieldedAddress: string; registration: Registration }
  status: { owner: string; registration: Registration; publicLamports: number }
  airdrop: { signature: string; publicLamports: number }
  register: { registration: Registration; signature?: string; alreadyRegistered?: boolean }
  deposit: { signature: string; prepareMs: number; submitMs: number }
  send: { signature: string; prepareMs: number; submitMs: number }
  transferPublic: { signature: string; confirmMs: number }
  balances: { private: PrivateBalance[]; publicLamports: number }
  activity: { activity: ActivityRow[] }
  prefetch: { complete: boolean; keys: { name: string; size: number; downloaded: number }[]; downloadMs: number }
  close: { closed: boolean }
}

/** A failed command: `error` is the wallet's error name, `detail` its fields. */
export class RingsError extends Error {
  readonly code: string
  readonly detail: string

  constructor(code: string, detail: string) {
    super(`${code}: ${detail}`)
    this.code = code
    this.detail = detail
  }
}

interface PrivateRingsNativeModule {
  isAvailable(): boolean
  keyDirectory(): string
  call(request: string): Promise<string>
}

/** The native module, or null in a build without it (web, tests, an older development build). */
export const PrivateRingsNative = requireOptionalNativeModule<PrivateRingsNativeModule>('PrivateRings')

/** Runs one command; resolves with its result and the time it took on the phone. */
export async function rings<C extends RingsCommand>(command: C): Promise<RingsResults[C['cmd']] & { ms: number }> {
  if (!PrivateRingsNative?.isAvailable()) throw new RingsError('unavailable', 'this build has no private rings')
  const answer = JSON.parse(await PrivateRingsNative.call(JSON.stringify(command))) as
    ({ ok: true; ms: number } & RingsResults[C['cmd']]) | { ok: false; ms: number; error: string; detail: string }
  if (!answer.ok) throw new RingsError(answer.error, answer.detail)
  return answer
}
