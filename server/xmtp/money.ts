// Which money Mia asks for (DECISIONS H-04, C-91, C-95).
//
// Real money by default: a micro-amount on mainnet that she sends straight back (refund.ts). She
// asks for it only while she can send it back: refunds are on, the amount fits in one refund,
// today's totals have room, her SOL pays the refund's fee, and this conversation has had fewer real
// requests today than one sender may be refunded. Otherwise, and whenever the person's app is set
// to practice money, she asks in practice money on devnet, which is not sent back: it has no value.
//
// The app names the person's money in the greeting it sends from "Say hi":
// lunko://hello/solana for real money, lunko://hello/solana-devnet for practice money, and with
// ?lang= the language the person reads, which picks the language of her script (script.ts). A plain
// greeting, typed or from an older app, gets real money when she can take it.

import { createHmac, hkdfSync } from 'node:crypto'

import { PAY_DECIMALS, type PayCluster, type PayCurrency, toBaseUnits } from './pay-request.ts'
import { appendLine, type Network, readLines, type RefundRules, rewrite } from './refund.ts'

export type MoneyKind = 'real' | 'practice'

export interface MoneyAsk {
  kind: MoneyKind
  cluster: PayCluster
  currency: PayCurrency
  /** As the request writes it: a plain decimal. */
  amount: string
  units: bigint
}

export interface MoneyConfig {
  /** Null while real money is off: refunds are off, or MIA_PAY_NETWORK=devnet. */
  real: MoneyAsk | null
  practice: MoneyAsk
}

/** Practice money: 0.001 SOL on devnet, the request a Seeker has already paid. */
export const PRACTICE: MoneyAsk = {
  amount: '0.001',
  cluster: 'devnet',
  currency: 'SOL',
  kind: 'practice',
  units: 1_000_000n,
}

/** Micro-amounts of real money: about $0.10 of USDC, $0.06 of SOL or $0.08 of SKR. */
const REAL_AMOUNT: Record<PayCurrency, string> = { SKR: '10', SOL: '0.001', USDC: '0.1' }

/**
 * Real money from MIA_PAY_CURRENCY (USDC by default) and MIA_PAY_AMOUNT, on unless
 * MIA_PAY_NETWORK=devnet, and only with refund rules that send mainnet payments back.
 * A setting that cannot be read stops her at start, before she asks anyone for anything.
 */
export function moneyFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  rules: RefundRules | null,
): MoneyConfig {
  const network = env.MIA_PAY_NETWORK ?? 'mainnet'
  if (network !== 'mainnet' && network !== 'devnet') throw new Error('MIA_PAY_NETWORK must be mainnet or devnet')
  const currency = env.MIA_PAY_CURRENCY ?? 'USDC'
  if (currency !== 'USDC' && currency !== 'SOL' && currency !== 'SKR') {
    throw new Error('MIA_PAY_CURRENCY must be USDC, SOL or SKR')
  }
  const amount = env.MIA_PAY_AMOUNT ?? REAL_AMOUNT[currency]
  const decimals = PAY_DECIMALS[currency]
  const parts = /^\d{1,6}(?:\.(\d{1,9}))?$/.exec(amount)
  if (!parts || (parts[1] ?? '').length > decimals) {
    throw new Error(`MIA_PAY_AMOUNT must be a plain decimal with at most ${decimals} decimals`)
  }
  const units = toBaseUnits(amount, decimals)
  if (units <= 0n) throw new Error('MIA_PAY_AMOUNT must be more than zero')
  if (network === 'devnet' || !rules?.networks.includes('mainnet')) return { practice: PRACTICE, real: null }
  if (units > rules.maxUnits[currency]) throw new Error('MIA_PAY_AMOUNT is more than one refund may send back')
  return { practice: PRACTICE, real: { amount, cluster: 'mainnet-beta', currency, kind: 'real', units } }
}

const GREETING = /^(👋|hi|hello|hey|hola|привіт|вітаю)[!.\s]*$/iu
/** The app's greeting, with the language the person reads when the app names it: ?lang=uk, ?lang=en-GB. */
const HELLO = /^lunko:\/\/hello\/(solana|solana-devnet)(?:\?lang=([A-Za-z]{2,3})(?:-[A-Za-z0-9]{1,8})*)?$/

/** The money a greeting asks for; null when the text is not a greeting. */
export function greeting(text: string): MoneyKind | null {
  const trimmed = text.trim()
  const hello = HELLO.exec(trimmed)
  if (hello) return hello[1] === 'solana-devnet' ? 'practice' : 'real'
  return GREETING.test(trimmed) ? 'real' : null
}

/** The language the app's greeting says the person reads, lower case and without a region; null when it names none. */
export function helloReader(text: string): string | null {
  return HELLO.exec(text.trim())?.[2]?.toLowerCase() ?? null
}

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

/**
 * The key for the quota's hashes of conversations, derived from Mia's database key (HKDF-SHA256,
 * RFC 5869), so that one secret never serves two purposes.
 */
export function quotaSecret(databaseKey: Uint8Array): Uint8Array {
  return new Uint8Array(hkdfSync('sha256', databaseKey, new Uint8Array(0), 'LUNKO real-money quota v1', 32))
}

/** Where the quota is kept: a file on Mia's volume and the key for its hashes (quotaSecret). */
export interface QuotaFile {
  path: string
  secret: Uint8Array
}

const QUOTA_LINE = /^[A-Za-z0-9_-]{22}$/

/**
 * Real-money requests per conversation per UTC day: never more than one sender may be refunded in a
 * day, so nobody is asked for real money that would then be held. With a file (quota.jsonl on her
 * volume) each request is written down and synced before she sends it, so a restart does not forget
 * it. A line holds the UTC day and a keyed hash of the conversation, never its id; lines of a past
 * day leave the file at start, at the first look on a new day and on her retention timer.
 */
export class RealMoneyQuota {
  readonly #limit: number
  readonly #now: () => number
  readonly #file: QuotaFile | null
  readonly #counts = new Map<string, number>()
  #day = ''
  /** Lines in the file, so a prune rewrites it only when something leaves. */
  #lines = 0

  /** Without `file` the quota lives in memory only (tests). */
  constructor(limit: number, now: () => number = Date.now, file: QuotaFile | null = null) {
    this.#limit = limit
    this.#now = now
    this.#file = file
    this.#day = utcDay(now())
    const lines = readLines(file?.path ?? null)
    this.#lines = lines.length
    for (const line of lines) {
      const key = this.#parse(line)
      if (key) this.#counts.set(key, (this.#counts.get(key) ?? 0) + 1)
    }
    this.prune()
  }

  /** The key of a line of today; null for a line of another day or one that cannot be read. */
  #parse(line: string): string | null {
    try {
      const value = JSON.parse(line) as { v?: unknown; day?: unknown; c?: unknown }
      if (value.v !== 1 || value.day !== this.#day || typeof value.c !== 'string' || !QUOTA_LINE.test(value.c))
        return null
      return value.c
    } catch {
      return null
    }
  }

  #key(conversation: string): string {
    if (!this.#file) return conversation
    return createHmac('sha256', this.#file.secret)
      .update(`LUNKO quota conversation v1\n${conversation}`)
      .digest('base64url')
      .slice(0, 22)
  }

  /** A new UTC day starts from nothing; a line of a past day left in the file is never counted. */
  #roll(): void {
    const day = utcDay(this.#now())
    if (day === this.#day) return
    this.#day = day
    this.#counts.clear()
  }

  /** Drops lines of a past day from the file: at start and on her retention timer (mia.ts). */
  prune(): void {
    this.#roll()
    const kept = [...this.#counts.values()].reduce((sum, count) => sum + count, 0)
    if (!this.#file || kept === this.#lines) return
    const lines = [...this.#counts].flatMap(([c, count]) =>
      Array.from({ length: count }, () => JSON.stringify({ v: 1, day: this.#day, c })),
    )
    rewrite(this.#file.path, lines)
    this.#lines = lines.length
  }

  has(conversation: string): boolean {
    this.#roll()
    return (this.#counts.get(this.#key(conversation)) ?? 0) < this.#limit
  }

  /** Counts one request; with a file, it is on disk before this returns, or this throws. */
  take(conversation: string): void {
    this.#roll()
    const key = this.#key(conversation)
    if (this.#file) {
      appendLine(this.#file.path, JSON.stringify({ v: 1, day: this.#day, c: key }))
      this.#lines += 1
    }
    this.#counts.set(key, (this.#counts.get(key) ?? 0) + 1)
  }
}

/** Why a request is in practice money: for her log. */
export type PracticeReason = 'set_by_person' | 'real_off' | 'quota' | 'quota_unsaved' | 'no_room'

/**
 * The money of Mia's next request in `conversation`: real money when the person's app asks for
 * it (or does not say) and she could send the payment back now; practice money otherwise.
 */
export async function chooseMoney(options: {
  wants: MoneyKind
  config: MoneyConfig
  conversation: string
  quota: RealMoneyQuota
  /** The refunder's room(): whether a payment of this much could be sent back now. */
  room: (currency: PayCurrency, units: bigint, network: Network) => Promise<boolean>
}): Promise<{ ask: MoneyAsk; reason?: PracticeReason }> {
  const { config, conversation, quota } = options
  if (options.wants === 'practice') return { ask: config.practice, reason: 'set_by_person' }
  const real = config.real
  if (!real) return { ask: config.practice, reason: 'real_off' }
  if (!quota.has(conversation)) return { ask: config.practice, reason: 'quota' }
  // Without an answer from the chain she cannot know that she could send the payment back.
  const room = await options.room(real.currency, real.units, 'mainnet').catch(() => false)
  if (!room) return { ask: config.practice, reason: 'no_room' }
  try {
    quota.take(conversation)
  } catch {
    // Not written down, the request would not outlive a restart: no real money she might then hold.
    return { ask: config.practice, reason: 'quota_unsaved' }
  }
  return { ask: real }
}
