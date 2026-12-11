// Mia's refunds (DECISIONS H-04, C-95). On mainnet Mia asks for a micro-amount and sends back
// exactly what she received, to the account it came from: once per request and once per payment,
// within the limits below, and never while her balance is under the floor. She signs only her own
// transfer, with her own service wallet (A-08); she never signs for anyone else. Practice money
// (devnet) is not sent back: it has no value.
//
// Off unless MIA_REFUNDS=on. The limits live here, in code, so that changing one is a reviewed change.
//
// The ledger (refunds.jsonl on Mia's volume) keeps what the rules need and nothing more: the request
// id, keyed hashes of the payment and of the sender (under a key derived for the ledger alone), the
// asset, the amount, the day and the outcome. No address, no signature, no message text. Records
// older than a week are dropped while Mia runs, on each new UTC day and on her retention timer (every
// 30 minutes, retention.ts).

import { createHmac, createPrivateKey, createPublicKey, hkdfSync } from 'node:crypto'
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeFileSync, writeSync } from 'node:fs'

import {
  type AccountMeta,
  AccountRole,
  type AccountSignerMeta,
  address,
  type Address,
  appendTransactionMessageInstructions,
  createSignerFromKeyPair,
  createTransactionMessage,
  getAddressEncoder,
  getBase64EncodedWireTransaction,
  getProgramDerivedAddress,
  getSignatureFromTransaction,
  type Instruction,
  isAddress,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE,
  type TransactionSigner,
} from '@solana/kit'

import { mintOf, type PayCluster, type PayCurrency, type PayRequestFields } from './pay-request.ts'

export type Network = 'devnet' | 'mainnet'

/** One JSON-RPC call through Lunko Edge (`/rpc/<network>`); resolves to the call's `result`. */
export type Rpc = (method: string, params: unknown[], network: Network) => Promise<unknown>

/**
 * The RPC answered with a JSON-RPC error, carrying its code. For sendTransaction only a failed
 * preflight (-32002) proves the transaction was not forwarded; any other error may come after it was.
 */
export class RpcAnswerError extends Error {
  readonly code: number | undefined

  constructor(code: number | undefined, message: string) {
    super(message)
    this.name = 'RpcAnswerError'
    this.code = code
  }
}

export interface RefundRules {
  /** The largest single refund of each asset, in base units. A larger payment waits for a person. */
  maxUnits: Record<PayCurrency, bigint>
  /** Refunds a day (UTC), all senders together. */
  dailyCount: number
  /** Refunds a day to one sender. */
  senderDailyCount: number
  /** The most of each asset refunded in a day, in base units. */
  dailyUnits: Record<PayCurrency, bigint>
  /** Mia never refunds below this balance, in lamports: the rent-exempt minimum with room to spare. */
  floorLamports: bigint
  /** Priority price, micro-lamports per compute unit (the app pays with the same). */
  computeUnitPrice: bigint
  /** The networks Mia sends payments back on: real money only. Practice money has no value to return. */
  networks: readonly Network[]
}

/** About $0.60 of SOL, $1 of USDC and $0.80 of SKR per refund, at prices of December 2026. */
export const DEFAULT_RULES: RefundRules = {
  maxUnits: { SKR: 100_000_000n, SOL: 10_000_000n, USDC: 1_000_000n },
  dailyCount: 50,
  senderDailyCount: 3,
  dailyUnits: { SKR: 1_000_000_000n, SOL: 100_000_000n, USDC: 10_000_000n },
  floorLamports: 1_000_000n,
  computeUnitPrice: 100_000n,
  networks: ['mainnet'],
}

/** The rules when MIA_REFUNDS=on; null (no refunds at all) otherwise. */
export function rulesFromEnv(env: Readonly<Record<string, string | undefined>>): RefundRules | null {
  return env.MIA_REFUNDS === 'on' ? DEFAULT_RULES : null
}

const SYSTEM_PROGRAM = address('11111111111111111111111111111111')
const TOKEN_PROGRAM = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
const COMPUTE_BUDGET_PROGRAM = address('ComputeBudget111111111111111111111111111111')
const ASSOCIATED_TOKEN_PROGRAM = address('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')

/** The token account a payment to `owner` lands in: the app pays to the associated one (execute-payment.ts). */
export async function associatedTokenAccount(owner: string, mint: string): Promise<Address> {
  const encoder = getAddressEncoder()
  const [account] = await getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM,
    seeds: [encoder.encode(address(owner)), encoder.encode(TOKEN_PROGRAM), encoder.encode(address(mint))],
  })
  return account
}

/** A transfer is 150 compute units and TransferChecked about 6 000; both with room to spare. */
export const REFUND_COMPUTE_UNITS = { sol: 3_000, token: 20_000 } as const
const BASE_FEE_LAMPORTS = 5_000n

/** The most a refund can cost Mia in fees: one signature and the priority price. */
export function refundFee(kind: 'sol' | 'token', computeUnitPrice: bigint): bigint {
  return BASE_FEE_LAMPORTS + (BigInt(REFUND_COMPUTE_UNITS[kind]) * computeUnitPrice + 999_999n) / 1_000_000n
}

// ---------------------------------------------------------------------------------------------
// The payment, as the chain tells it (getTransaction, jsonParsed)

interface ParsedInfo {
  authority?: unknown
  destination?: unknown
  lamports?: unknown
  mint?: unknown
  source?: unknown
  tokenAmount?: { amount?: unknown; decimals?: unknown }
}

interface ParsedInstruction {
  program?: string
  programId?: string
  parsed?: { type?: string; info?: ParsedInfo }
}

interface TokenBalance {
  accountIndex: number
  mint?: string
  owner?: string
  uiTokenAmount?: { amount?: unknown }
}

export interface PaidTransaction {
  meta: {
    err: unknown
    preBalances?: unknown[]
    postBalances?: unknown[]
    preTokenBalances?: TokenBalance[]
    postTokenBalances?: TokenBalance[]
  } | null
  transaction: { message: { accountKeys: ({ pubkey: string } | string)[]; instructions: ParsedInstruction[] } }
}

export type HoldReason =
  /** No single confirmed transfer to Mia for this request. */
  | 'not_paid'
  /** More than one transfer to Mia, or her balance did not grow by the amount. */
  | 'ambiguous'
  /** The sender cannot be told, or is Mia herself. */
  | 'sender'
  /** A token program other than the classic one. */
  | 'asset'
  | 'over_limit'
  | 'daily_limit'
  | 'sender_limit'
  | 'low_balance'
  /** A payment in practice money: nothing of value to send back. */
  | 'practice'

export type RefundPlan =
  | { ok: false; reason: HoldReason }
  | { ok: true; kind: 'sol'; currency: PayCurrency; units: bigint; sender: string; to: string }
  | {
      ok: true
      kind: 'token'
      currency: PayCurrency
      units: bigint
      sender: string
      /** Mia's token account that received the payment. */
      from: string
      /** The token account the payment came from. */
      to: string
      mint: string
      decimals: number
    }

/** A whole number from a JSON number or string; null for anything else. */
function whole(value: unknown): bigint | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return BigInt(value)
  if (typeof value === 'string' && /^\d{1,20}$/.test(value)) return BigInt(value)
  return null
}

const utcDay = (ms: number) => new Date(ms).toISOString().slice(0, 10)

const hold = (reason: HoldReason): RefundPlan => ({ ok: false, reason })

/**
 * What to send back for a confirmed payment of `request`: exactly the amount of its one transfer
 * to Mia, to the account that amount came from. Anything less clear is held for a person.
 */
export function refundPlan(found: PaidTransaction, request: PayRequestFields): RefundPlan {
  const meta = found.meta
  if (!meta || meta.err !== null) return hold('not_paid')
  const keys = found.transaction.message.accountKeys.map((key) => (typeof key === 'string' ? key : key.pubkey))
  if (!keys.includes(request.reference)) return hold('not_paid')
  const mia = request.recipient
  const instructions = found.transaction.message.instructions

  if (request.currency === 'SOL') {
    const transfers = instructions.filter(
      (item) => item.program === 'system' && item.parsed?.type === 'transfer' && item.parsed.info?.destination === mia,
    )
    const info = transfers[0]?.parsed?.info
    if (!info) return hold('not_paid')
    if (transfers.length > 1) return hold('ambiguous')
    const units = whole(info.lamports)
    const sender = String(info.source ?? '')
    if (units === null || units === 0n) return hold('not_paid')
    if (!isAddress(sender) || sender === mia) return hold('sender')
    const index = keys.indexOf(mia)
    const grew = (whole(meta.postBalances?.[index]) ?? 0n) - (whole(meta.preBalances?.[index]) ?? 0n)
    if (grew < units) return hold('ambiguous')
    return { currency: 'SOL', kind: 'sol', ok: true, sender, to: sender, units }
  }

  const balanceAt = (list: TokenBalance[] | undefined, index: number) =>
    index < 0 ? undefined : list?.find((balance) => balance.accountIndex === index)
  const transfers = instructions.filter((item) => {
    const info = item.parsed?.info
    if (item.program !== 'spl-token' || item.parsed?.type !== 'transferChecked' || info?.mint !== request.mint)
      return false
    return balanceAt(meta.postTokenBalances, keys.indexOf(String(info.destination)))?.owner === mia
  })
  const transfer = transfers[0]
  const info = transfer?.parsed?.info
  if (!transfer || !info || !request.mint) return hold('not_paid')
  if (transfers.length > 1) return hold('ambiguous')
  if (transfer.programId !== TOKEN_PROGRAM) return hold('asset')
  const units = whole(info.tokenAmount?.amount)
  const decimals = info.tokenAmount?.decimals
  if (units === null || units === 0n || typeof decimals !== 'number') return hold('not_paid')
  const source = String(info.source ?? '')
  const destination = String(info.destination ?? '')
  // Whose money it was: the owner of the token account it left, before the payment.
  const from = balanceAt(meta.preTokenBalances, keys.indexOf(source))
  const sender = from?.owner ?? ''
  if (!isAddress(source) || !isAddress(sender) || sender === mia || from?.mint !== request.mint) return hold('sender')
  const index = keys.indexOf(destination)
  const grew =
    (whole(balanceAt(meta.postTokenBalances, index)?.uiTokenAmount?.amount) ?? 0n) -
    (whole(balanceAt(meta.preTokenBalances, index)?.uiTokenAmount?.amount) ?? 0n)
  if (grew < units) return hold('ambiguous')
  return {
    currency: request.currency,
    decimals,
    from: destination,
    kind: 'token',
    mint: request.mint,
    ok: true,
    sender,
    to: source,
    units,
  }
}

// ---------------------------------------------------------------------------------------------
// The refund transaction: the same instructions the app builds for a payment (payment-instructions.ts)

type RefundAccount = AccountMeta | AccountSignerMeta
type RefundInstruction = Instruction<string, readonly RefundAccount[]>

function littleEndian(value: bigint, bytes: number): Uint8Array {
  const out = new Uint8Array(bytes)
  let rest = value
  for (let index = 0; index < bytes; index += 1) {
    out[index] = Number(rest & 0xffn)
    rest >>= 8n
  }
  return out
}

function concat(...parts: (number | Uint8Array)[]): Uint8Array {
  const chunks = parts.map((part) => (typeof part === 'number' ? Uint8Array.of(part) : part))
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function refundInstructions(
  plan: Extract<RefundPlan, { ok: true }>,
  mia: TransactionSigner,
  computeUnitPrice: bigint,
): RefundInstruction[] {
  const budget: RefundInstruction[] = [
    {
      data: concat(2, littleEndian(BigInt(REFUND_COMPUTE_UNITS[plan.kind]), 4)),
      programAddress: COMPUTE_BUDGET_PROGRAM,
    },
    { data: concat(3, littleEndian(computeUnitPrice, 8)), programAddress: COMPUTE_BUDGET_PROGRAM },
  ]
  if (plan.kind === 'sol') {
    return [
      ...budget,
      {
        accounts: [
          { address: mia.address, role: AccountRole.WRITABLE_SIGNER, signer: mia },
          { address: address(plan.to), role: AccountRole.WRITABLE },
        ],
        data: concat(littleEndian(2n, 4), littleEndian(plan.units, 8)),
        programAddress: SYSTEM_PROGRAM,
      },
    ]
  }
  return [
    ...budget,
    {
      accounts: [
        { address: address(plan.from), role: AccountRole.WRITABLE },
        { address: address(plan.mint), role: AccountRole.READONLY },
        { address: address(plan.to), role: AccountRole.WRITABLE },
        { address: mia.address, role: AccountRole.READONLY_SIGNER, signer: mia },
      ],
      data: concat(12, littleEndian(plan.units, 8), plan.decimals),
      programAddress: TOKEN_PROGRAM,
    },
  ]
}

type Lifetime = Parameters<typeof setTransactionMessageLifetimeUsingBlockhash>[0]

/** The refund for `plan` as a message: Mia pays the fee and is the only signer. */
export function refundMessage(
  plan: Extract<RefundPlan, { ok: true }>,
  mia: TransactionSigner,
  computeUnitPrice: bigint,
  latest: { blockhash: string; lastValidBlockHeight: bigint },
) {
  return pipe(
    createTransactionMessage({ version: 0 }),
    (draft) => setTransactionMessageFeePayerSigner(mia, draft),
    (draft) => setTransactionMessageLifetimeUsingBlockhash(latest as Lifetime, draft),
    (draft) => appendTransactionMessageInstructions(refundInstructions(plan, mia, computeUnitPrice), draft),
  )
}

/** Mia's wallet as a transaction signer, from her PKCS#8 key; the key never leaves the crypto API. */
export async function walletSigner(pkcs8Hex: string): Promise<TransactionSigner> {
  const der = Buffer.from(pkcs8Hex, 'hex')
  const spki = createPublicKey(createPrivateKey({ format: 'der', key: der, type: 'pkcs8' })).export({
    format: 'der',
    type: 'spki',
  })
  const [privateKey, publicKey] = await Promise.all([
    crypto.subtle.importKey('pkcs8', der, { name: 'Ed25519' }, false, ['sign']),
    crypto.subtle.importKey('spki', spki, { name: 'Ed25519' }, true, ['verify']),
  ])
  return createSignerFromKeyPair({ privateKey, publicKey })
}

// ---------------------------------------------------------------------------------------------
// The ledger

export type RefundStatus = 'held' | 'sending' | 'refunded' | 'failed' | 'failed_onchain' | 'unknown'

/**
 * After these, the request and the payment are never refunded again: the refund went out, or may
 * have. `held` and `failed` moved nothing, so a later notice of the same payment may try again.
 */
const FINAL: ReadonlySet<RefundStatus> = new Set(['sending', 'refunded', 'failed_onchain', 'unknown'])
const STATUSES: ReadonlySet<string> = new Set(['held', 'sending', 'refunded', 'failed', 'failed_onchain', 'unknown'])
const CURRENCIES: ReadonlySet<string> = new Set(['SOL', 'USDC', 'SKR'])
/**
 * A week: longer than any request stays in Mia's RequestBook (its lifetime and a day), so a payment
 * whose record is gone can no longer find a request to be refunded against.
 */
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000

interface LedgerRecord {
  v: 1
  at: string
  day: string
  request: string
  payment: string
  sender: string
  currency: PayCurrency
  units: string
  status: RefundStatus
  reason?: string
}

// Line files on Mia's volume: the ledger and the request book here, and the real-money quota in money.ts.

/** Appends one line and syncs it to disk before it returns. */
export function appendLine(path: string, line: string): void {
  const fd = openSync(path, 'a', 0o600)
  try {
    writeSync(fd, `${line}\n`)
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
}

/** Replaces the file with `lines` in one rename, so a crash leaves the old file or the new one. */
export function rewrite(path: string, lines: string[]): void {
  const next = `${path}.next`
  writeFileSync(next, lines.map((line) => `${line}\n`).join(''), { mode: 0o600 })
  renameSync(next, path)
}

/** The file's non-empty lines; none when there is no path or no file yet. */
export function readLines(path: string | null): string[] {
  if (!path || !existsSync(path)) return []
  return readFileSync(path, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
}

function parseRecord(line: string): LedgerRecord | null {
  try {
    const value = JSON.parse(line) as Partial<LedgerRecord>
    const fields = [value.at, value.day, value.request, value.payment, value.sender, value.units]
    if (value.v !== 1 || fields.some((field) => typeof field !== 'string')) return null
    if (!STATUSES.has(String(value.status)) || !CURRENCIES.has(String(value.currency))) return null
    if (!/^\d{1,20}$/.test(String(value.units)) || Number.isNaN(Date.parse(String(value.at)))) return null
    return value as LedgerRecord
  } catch {
    return null
  }
}

export interface DayTotals {
  count: number
  senders: Map<string, number>
  units: Map<PayCurrency, bigint>
}

/**
 * The key for the ledger's hashes, derived from Mia's database key (HKDF-SHA256, RFC 5869), so that
 * one secret never serves two purposes.
 */
export function ledgerSecret(databaseKey: Uint8Array): Uint8Array {
  return new Uint8Array(hkdfSync('sha256', databaseKey, new Uint8Array(0), 'LUNKO refund ledger v1', 32))
}

export class RefundLedger {
  readonly #path: string | null
  readonly #now: () => number
  #records: LedgerRecord[] = []
  readonly #byRequest = new Map<string, LedgerRecord>()
  readonly #byPayment = new Map<string, LedgerRecord>()
  /** Lines in the file, so a prune rewrites it only when something left. */
  #lines = 0
  #prunedDay = ''

  /** `path` null keeps the ledger in memory only (tests). `now` is the clock the week is kept by. */
  constructor(path: string | null, now: () => number = Date.now) {
    this.#path = path
    this.#now = now
    const lines = readLines(path)
    this.#lines = lines.length
    for (const line of lines) {
      const record = parseRecord(line)
      if (record) this.#remember(record)
    }
    this.prune()
  }

  #remember(record: LedgerRecord): void {
    this.#records.push(record)
    this.#byRequest.set(record.request, record)
    this.#byPayment.set(record.payment, record)
  }

  /**
   * Drops records older than a week, from the file first and then from memory. Runs at start, on
   * the first record of each UTC day, and on Mia's retention timer (every 30 minutes), so the week
   * holds while she runs.
   */
  prune(): void {
    const now = this.#now()
    const kept = this.#records.filter((record) => Date.parse(record.at) >= now - RETENTION_MS)
    if (this.#path && kept.length !== this.#lines) {
      rewrite(
        this.#path,
        kept.map((record) => JSON.stringify(record)),
      )
      this.#lines = kept.length
    }
    if (kept.length !== this.#records.length) {
      this.#records = []
      this.#byRequest.clear()
      this.#byPayment.clear()
      for (const record of kept) this.#remember(record)
    }
    this.#prunedDay = utcDay(now)
  }

  /** Written to disk (and synced) before the call returns: a `sending` record outlives a crash. */
  append(record: LedgerRecord): void {
    if (utcDay(this.#now()) !== this.#prunedDay) this.prune()
    if (this.#path) {
      appendLine(this.#path, JSON.stringify(record))
      this.#lines += 1
    }
    this.#remember(record)
  }

  isFinal(request: string, payment: string): boolean {
    const byRequest = this.#byRequest.get(request)
    const byPayment = this.#byPayment.get(payment)
    return Boolean((byRequest && FINAL.has(byRequest.status)) || (byPayment && FINAL.has(byPayment.status)))
  }

  /** Refunds that went out, or may have, on `day`. */
  day(day: string): DayTotals {
    const totals: DayTotals = { count: 0, senders: new Map(), units: new Map() }
    for (const record of this.#byRequest.values()) {
      if (record.day !== day || !FINAL.has(record.status)) continue
      totals.count += 1
      totals.senders.set(record.sender, (totals.senders.get(record.sender) ?? 0) + 1)
      totals.units.set(record.currency, (totals.units.get(record.currency) ?? 0n) + BigInt(record.units))
    }
    return totals
  }
}

// ---------------------------------------------------------------------------------------------
// The requests Mia sent

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const CLUSTERS: ReadonlySet<string> = new Set(['devnet', 'mainnet-beta'])
/** A payment of a request that has just expired still finds it for a day, so it can be refunded. */
const REQUEST_GRACE_MS = 24 * 60 * 60 * 1000

function parseRequest(line: string): PayRequestFields | null {
  try {
    const value = JSON.parse(line) as Partial<PayRequestFields>
    if (!UUID.test(String(value.requestId)) || !CLUSTERS.has(String(value.cluster))) return null
    if (!isAddress(String(value.recipient)) || !isAddress(String(value.reference))) return null
    if (!CURRENCIES.has(String(value.currency)) || !/^\d{1,12}(\.\d{1,9})?$/.test(String(value.amount))) return null
    if (value.mint !== null && !isAddress(String(value.mint))) return null
    if (typeof value.handle !== 'string' || Number.isNaN(Date.parse(String(value.expiresAt)))) return null
    return value as PayRequestFields
  } catch {
    return null
  }
}

/**
 * Mia's own requests, kept on her volume, so that a payment made after a restart still finds the
 * request it pays. They hold nothing about the reader: Mia's address, the amount, the reference.
 */
export class RequestBook {
  readonly #path: string | null
  readonly #now: () => number
  readonly #requests = new Map<string, PayRequestFields>()
  /** Lines in the file, so a prune rewrites it only when something left. */
  #lines = 0
  #prunedDay = ''

  /** `path` null keeps the book in memory only (tests). */
  constructor(path: string | null, now: () => number = Date.now) {
    this.#path = path
    this.#now = now
    const lines = readLines(path)
    this.#lines = lines.length
    for (const line of lines) {
      const request = parseRequest(line)
      if (request) this.#requests.set(request.requestId, request)
    }
    this.prune()
  }

  /**
   * Drops requests a day past their expiry, from the file first and then from memory. Runs at
   * start, on the first request of each UTC day, and on Mia's retention timer (every 30 minutes).
   */
  prune(): void {
    const now = this.#now()
    const kept = [...this.#requests.values()].filter(
      (request) => Date.parse(String(request.expiresAt)) + REQUEST_GRACE_MS >= now,
    )
    if (this.#path && kept.length !== this.#lines) {
      rewrite(
        this.#path,
        kept.map((request) => JSON.stringify(request)),
      )
      this.#lines = kept.length
    }
    if (kept.length !== this.#requests.size) {
      this.#requests.clear()
      for (const request of kept) this.#requests.set(request.requestId, request)
    }
    this.#prunedDay = utcDay(now)
  }

  add(request: PayRequestFields): void {
    if (utcDay(this.#now()) !== this.#prunedDay) this.prune()
    if (this.#path) {
      appendLine(this.#path, JSON.stringify(request))
      this.#lines += 1
    }
    this.#requests.set(request.requestId, request)
  }

  get(requestId: string): PayRequestFields | undefined {
    return this.#requests.get(requestId)
  }
}

// ---------------------------------------------------------------------------------------------
// The refunder

export interface RefundOutcome {
  status: 'refunded' | 'already' | 'held' | 'failed' | 'failed_onchain' | 'unknown'
  reason?: string
}

export interface RefunderOptions {
  rules: RefundRules
  ledger: RefundLedger
  rpc: Rpc
  /** Mia's wallet; the requests' recipient. */
  signer: TransactionSigner
  /** Key for the ledger's hashes of payments and senders: ledgerSecret(), a key for nothing else. */
  secret: Uint8Array
  now?: () => number
  sleep?: (ms: number) => Promise<void>
  /** Between looks at the chain while the refund confirms. */
  pollMs?: number
  /**
   * Gives up looking after this long, if the chain cannot settle it. A blockhash lives about 150
   * blocks (a minute or so) and finality trails by about 32 slots: 3 minutes leaves room.
   */
  guardMs?: number
}

interface SignatureStatus {
  err?: unknown
  confirmationStatus?: string | null
}

const networkOf = (cluster: PayCluster): Network => (cluster === 'mainnet-beta' ? 'mainnet' : 'devnet')

export function createRefunder(options: RefunderOptions) {
  const { ledger, rpc, rules, signer } = options
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const pollMs = options.pollMs ?? 3_000
  const guardMs = options.guardMs ?? 180_000
  const keyed = (kind: 'payment' | 'sender', value: string) =>
    createHmac('sha256', options.secret).update(`LUNKO refund ${kind} v1\n${value}`).digest('base64url').slice(0, 22)

  /**
   * Until the chain says: confirmed, failed, or expired without landing. "Expired" needs proof that
   * holds across the nodes of a pool, any of which may answer any call: the finalized block height
   * is past the refund's last valid height, so no block still to come may carry it; and the node
   * that answered the status had reached that finalized slot, so a block that did carry it shows.
   * Without both, Mia keeps looking, and past the guard the refund is `unknown`: never sent again.
   */
  async function confirm(signature: string, lastValid: bigint, network: Network): Promise<RefundOutcome> {
    const deadline = now() + guardMs
    while (now() < deadline) {
      await sleep(pollMs)
      try {
        // Finality first: the status that follows must come from a node at least that far on.
        const final = (await rpc('getEpochInfo', [{ commitment: 'finalized' }], network)) as {
          absoluteSlot?: unknown
          blockHeight?: unknown
        }
        const answer = (await rpc(
          'getSignatureStatuses',
          [[signature], { searchTransactionHistory: true }],
          network,
        )) as {
          context?: { slot?: unknown }
          value?: (SignatureStatus | null)[]
        }
        const status = answer.value?.[0]
        if (status && (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized')) {
          return status.err === null || status.err === undefined ? { status: 'refunded' } : { status: 'failed_onchain' }
        }
        const finalHeight = whole(final.blockHeight)
        const finalSlot = whole(final.absoluteSlot)
        const seenSlot = whole(answer.context?.slot)
        const pastLifetime = finalHeight !== null && finalHeight > lastValid
        const seenFinal = finalSlot !== null && seenSlot !== null && seenSlot >= finalSlot
        if (!status && pastLifetime && seenFinal) return { reason: 'expired', status: 'failed' }
      } catch {
        // The chain may be out of reach for a moment; keep looking until the guard.
      }
    }
    return { status: 'unknown' }
  }

  /** Mia's SOL, in lamports; null when the answer is not a whole number. */
  async function solBalance(network: Network): Promise<bigint | null> {
    const sol = (await rpc('getBalance', [signer.address, { commitment: 'confirmed' }], network)) as { value?: unknown }
    return whole(sol.value)
  }

  /** Her token accounts seen open, by network and mint: only she could close one, and she never does. */
  const openAccounts = new Set<string>()

  /**
   * Whether Mia's account for `currency` is open. If it is not, the app opens it on the way and the
   * payer pays its rent, more than the payment, which no refund gives back. SOL needs no account.
   */
  async function accountOpen(currency: PayCurrency, network: Network): Promise<boolean> {
    if (currency === 'SOL') return true
    const mint = mintOf(network === 'mainnet' ? 'mainnet-beta' : 'devnet', currency)
    if (!mint) return false
    const key = `${network} ${mint}`
    if (openAccounts.has(key)) return true
    const account = await associatedTokenAccount(signer.address, mint)
    const info = (await rpc('getAccountInfo', [account, { commitment: 'confirmed', encoding: 'base64' }], network)) as {
      value?: { owner?: unknown } | null
    }
    const open = info.value?.owner === TOKEN_PROGRAM
    if (open) openAccounts.add(key)
    return open
  }

  async function attempt(signature: string, request: PayRequestFields, found: PaidTransaction): Promise<RefundOutcome> {
    if (request.recipient !== signer.address) return { reason: 'sender', status: 'held' }
    if (!rules.networks.includes(networkOf(request.cluster))) return { reason: 'practice', status: 'held' }
    const plan = refundPlan(found, request)
    if (!plan.ok) return { reason: plan.reason, status: 'held' }
    const payment = keyed('payment', signature)
    if (ledger.isFinal(request.requestId, payment)) return { status: 'already' }
    const network = networkOf(request.cluster)
    const day = utcDay(now())
    const sender = keyed('sender', plan.sender)
    const record = (status: RefundStatus, reason?: string) =>
      ledger.append({
        at: new Date(now()).toISOString(),
        currency: plan.currency,
        day,
        payment,
        request: request.requestId,
        sender,
        status,
        units: plan.units.toString(),
        v: 1,
        ...(reason ? { reason } : {}),
      })
    const held = (reason: HoldReason): RefundOutcome => {
      record('held', reason)
      return { reason, status: 'held' }
    }

    const today = ledger.day(day)
    if (plan.units > rules.maxUnits[plan.currency]) return held('over_limit')
    if (today.count >= rules.dailyCount) return held('daily_limit')
    if ((today.units.get(plan.currency) ?? 0n) + plan.units > rules.dailyUnits[plan.currency])
      return held('daily_limit')
    if ((today.senders.get(sender) ?? 0) >= rules.senderDailyCount) return held('sender_limit')

    const fee = refundFee(plan.kind, rules.computeUnitPrice)
    const balance = await solBalance(network)
    if (balance === null || balance < rules.floorLamports + fee + (plan.kind === 'sol' ? plan.units : 0n)) {
      return held('low_balance')
    }
    if (plan.kind === 'token') {
      const token = (await rpc('getTokenAccountBalance', [plan.from, { commitment: 'confirmed' }], network)) as {
        value?: { amount?: unknown }
      }
      const amount = whole(token.value?.amount)
      if (amount === null || amount < plan.units) return held('low_balance')
    }

    const latest = (await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }], network)) as {
      value: { blockhash: string; lastValidBlockHeight: number }
    }
    const lifetime = {
      blockhash: latest.value.blockhash,
      lastValidBlockHeight: BigInt(latest.value.lastValidBlockHeight),
    }
    const transaction = await signTransactionMessageWithSigners(
      refundMessage(plan, signer, rules.computeUnitPrice, lifetime),
    )
    const refund = getSignatureFromTransaction(transaction)

    // From here on the refund counts as made: written down before it is sent.
    record('sending')
    try {
      await rpc(
        'sendTransaction',
        [getBase64EncodedWireTransaction(transaction), { encoding: 'base64', preflightCommitment: 'confirmed' }],
        network,
      )
    } catch (error) {
      // Only a failed preflight keeps the refund at the RPC: the node answers it before forwarding
      // anything. Any other error, an answer or a lost one, may come after the refund went out:
      // the chain decides below.
      if (
        error instanceof RpcAnswerError &&
        error.code === SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE
      ) {
        record('failed', 'rejected')
        return { reason: 'rejected', status: 'failed' }
      }
    }
    const outcome = await confirm(refund, lifetime.lastValidBlockHeight, network)
    record(outcome.status as RefundStatus, outcome.reason)
    return outcome
  }

  let queue: Promise<unknown> = Promise.resolve()
  return {
    /** One refund at a time, so the limits and the ledger always see the one before. */
    refund(input: { signature: string; request: PayRequestFields; found: PaidTransaction }): Promise<RefundOutcome> {
      const run = queue.then(() => attempt(input.signature, input.request, input.found))
      queue = run.catch(() => undefined)
      return run
    },

    /**
     * Whether a payment of `units` of `currency` made now on `network` could be sent back whole:
     * refunds are made there, the amount is within one refund, today's totals have room, her SOL
     * pays the refund's fee above the floor, and her account for the token is open. Mia asks for
     * real money only when this holds (money.ts). The per-sender limit cannot be known before the
     * payment; money.ts keeps it per conversation.
     */
    async room(currency: PayCurrency, units: bigint, network: Network): Promise<boolean> {
      if (!rules.networks.includes(network) || units <= 0n || units > rules.maxUnits[currency]) return false
      const today = ledger.day(utcDay(now()))
      if (today.count >= rules.dailyCount) return false
      if ((today.units.get(currency) ?? 0n) + units > rules.dailyUnits[currency]) return false
      const balance = await solBalance(network)
      const fee = refundFee(currency === 'SOL' ? 'sol' : 'token', rules.computeUnitPrice)
      if (balance === null || balance < rules.floorLamports + fee) return false
      return accountOpen(currency, network)
    },

    /**
     * 'low' once her wallet on `network` needs a top-up: her SOL would not pay a full day of refunds
     * at the limit above the floor, or her account for `currency` is not open yet. The sign comes
     * well before a refund is held for want of SOL.
     */
    async funds(network: Network, currency: PayCurrency): Promise<'ok' | 'low'> {
      const balance = await solBalance(network)
      const day = rules.floorLamports + BigInt(rules.dailyCount) * refundFee('token', rules.computeUnitPrice)
      if (balance === null || balance < day) return 'low'
      return (await accountOpen(currency, network)) ? 'ok' : 'low'
    },
  }
}

export type Refunder = ReturnType<typeof createRefunder>
