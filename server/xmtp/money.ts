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

import { PAY_DECIMALS, type PayCluster, type PayCurrency, toBaseUnits } from './pay-request.ts'
import type { Network, RefundRules } from './refund.ts'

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
export function moneyFromEnv(env: Readonly<Record<string, string | undefined>>, rules: RefundRules | null): MoneyConfig {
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
 * Real-money requests per conversation per UTC day, in memory only: never more than one sender
 * may be refunded in a day, so nobody is asked for real money that would then be held. A restart
 * forgets; the refund ledger still keeps the per-sender limit.
 */
export class RealMoneyQuota {
  readonly #limit: number
  readonly #now: () => number
  readonly #counts = new Map<string, number>()
  #day = ''

  constructor(limit: number, now: () => number = Date.now) {
    this.#limit = limit
    this.#now = now
  }

  #today(): Map<string, number> {
    const day = utcDay(this.#now())
    if (day !== this.#day) {
      this.#day = day
      this.#counts.clear()
    }
    return this.#counts
  }

  has(conversation: string): boolean {
    return (this.#today().get(conversation) ?? 0) < this.#limit
  }

  take(conversation: string): void {
    const counts = this.#today()
    counts.set(conversation, (counts.get(conversation) ?? 0) + 1)
  }
}

/** Why a request is in practice money: for her log. */
export type PracticeReason = 'set_by_person' | 'real_off' | 'quota' | 'no_room'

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
  quota.take(conversation)
  return { ask: real }
}
