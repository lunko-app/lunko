import {
  AccountRole,
  address,
  type Address,
  appendTransactionMessageInstruction,
  assertIsTransactionMessageWithSingleSendingSigner,
  compileTransactionMessage,
  createTransactionMessage,
  getBase58Decoder,
  getBase64Decoder,
  getCompiledTransactionMessageEncoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type Signature,
  signAndSendTransactionMessageWithSigners,
  type TransactionMessageBytesBase64,
  type TransactionSendingSigner,
} from '@solana/kit'
import type { Account } from '@/adapters/wallet'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'
import { assertGenesis } from '@/features/cluster/data-access/genesis'
import { readLimit } from '@/features/pay/util/read-limit'

const SYSTEM_PROGRAM = address('11111111111111111111111111111111')
const SYSTEM_TRANSFER = 2

// Answers of the wallet protocol (Mobile Wallet Adapter).
export const WALLET_AUTHORIZATION_FAILED = -1
export const WALLET_NOT_SIGNED = -3
export const WALLET_NOT_SUBMITTED = -4

export function walletErrorCode(error: unknown): unknown {
  return error !== null && typeof error === 'object' && 'code' in error ? error.code : undefined
}

/** Wallet answers after which the payment cannot have been sent, so the app stops looking for it. */
function walletSentNothing(error: unknown): boolean {
  const code = walletErrorCode(error)
  return code === WALLET_NOT_SIGNED || code === WALLET_AUTHORIZATION_FAILED || code === 'ERROR_WALLET_NOT_FOUND'
}

/** System Program transfer: instruction 2, then the amount as a little-endian u64. */
export function transferSolInstruction(source: TransactionSendingSigner, destination: Address, lamports: bigint) {
  const data = new Uint8Array(12)
  data[0] = SYSTEM_TRANSFER
  let rest = lamports
  for (let index = 4; index < 12; index += 1) {
    data[index] = Number(rest & 0xffn)
    rest >>= 8n
  }
  return {
    accounts: [
      { address: source.address, role: AccountRole.WRITABLE_SIGNER, signer: source },
      { address: destination, role: AccountRole.WRITABLE },
    ],
    data,
    programAddress: SYSTEM_PROGRAM,
  }
}

export class NotEnoughPracticeSol extends Error {
  constructor(
    readonly balance: bigint,
    readonly needed: bigint,
  ) {
    super(
      `The wallet has ${Number(balance) / 1e9} SOL in practice money; this payment needs ${Number(needed) / 1e9} SOL with the fee.`,
    )
  }
}

/** The wallet stopped without an answer, and the payment did not reach the network before it could no longer arrive. */
export class PracticePaymentMissing extends Error {
  constructor(readonly walletError: unknown) {
    super('The wallet stopped without an answer and the payment did not reach the network.')
  }
}

/** The wallet stopped without an answer, and the app could not reach the network to learn what happened. */
export class PracticePaymentUnchecked extends Error {
  constructor(readonly walletError: unknown) {
    super('The wallet stopped without an answer and the app could not check the network.')
  }
}

export interface PaymentTiming {
  /** How often the app asks the network for the payment. */
  pollMs: number
  /** After the wallet stops without an answer, how long a payment it signed might still arrive. */
  graceMs: number
  /** How long the app keeps trying when it cannot reach the network at all. */
  giveUpMs: number
  now: () => number
  sleep: (ms: number) => Promise<void>
}

const DEFAULT_TIMING: PaymentTiming = {
  giveUpMs: 180_000,
  graceMs: 90_000,
  now: () => Date.now(),
  pollMs: 3_000,
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
}

interface PaymentTarget {
  lamports: bigint
  /** The newest transaction of the recipient before this payment: only newer ones can be this payment. */
  newerThan: Signature | undefined
  payer: Address
  recipient: Address
}

async function newestSignatureOf(client: SolanaClient, account: Address): Promise<Signature | undefined> {
  const [newest] = await client.rpc
    .getSignaturesForAddress(account, { commitment: 'confirmed', limit: 1 })
    .send(readLimit())
  return newest?.signature
}

/** Whether a transaction is this payment: sent by the payer and paying the recipient at least the amount. */
async function isThisPayment(
  client: SolanaClient,
  signature: Signature,
  target: PaymentTarget,
): Promise<'yes' | 'no' | 'unknown'> {
  const transaction = await client.rpc
    .getTransaction(signature, { commitment: 'confirmed', encoding: 'json', maxSupportedTransactionVersion: 1 })
    .send(readLimit())
  if (!transaction?.meta) return 'unknown'
  const keys = transaction.transaction.message.accountKeys
  if (keys[0] !== target.payer) return 'no'
  const index = keys.indexOf(target.recipient)
  if (index < 0) return 'no'
  // A failed attempt is still this payment: the receipt step reports that the network refused it.
  if (transaction.meta.err) return 'yes'
  const received = (transaction.meta.postBalances[index] ?? 0n) - (transaction.meta.preBalances[index] ?? 0n)
  return received >= target.lamports ? 'yes' : 'no'
}

/** One look at the network for this payment. */
async function lookForPayment(
  client: SolanaClient,
  target: PaymentTarget,
  notThisPayment: Set<string>,
): Promise<Signature | null> {
  const recent = await client.rpc
    .getSignaturesForAddress(target.recipient, {
      commitment: 'confirmed',
      limit: 20,
      ...(target.newerThan ? { until: target.newerThan } : {}),
    })
    .send(readLimit())
  for (const { signature } of recent) {
    if (notThisPayment.has(signature)) continue
    const verdict = await isThisPayment(client, signature, target)
    if (verdict === 'yes') return signature
    if (verdict === 'no') notThisPayment.add(signature)
  }
  return null
}

/** Keeps looking until the payment shows up; a failed look is tried again. Returns null once stopped. */
async function watchForPayment(
  client: SolanaClient,
  target: PaymentTarget,
  stop: AbortSignal,
  timing: PaymentTiming,
): Promise<Signature | null> {
  const notThisPayment = new Set<string>()
  while (!stop.aborted) {
    await timing.sleep(timing.pollMs)
    if (stop.aborted) break
    try {
      const found = await lookForPayment(client, target, notThisPayment)
      if (found) return found
    } catch {
      // The next look tries again.
    }
  }
  return null
}

/** Resolves once a payment signed for this request can no longer reach the network, or when the app gives up. */
async function waitUntilTooLate(
  client: SolanaClient,
  lastValidBlockHeight: bigint,
  notBefore: number,
  stop: AbortSignal,
  timing: PaymentTiming,
): Promise<'too-late' | 'unknown'> {
  const giveUpAt = notBefore + timing.giveUpMs
  while (!stop.aborted && timing.now() < giveUpAt) {
    if (timing.now() >= notBefore) {
      try {
        const height = await client.rpc.getBlockHeight({ commitment: 'confirmed' }).send(readLimit())
        if (height > lastValidBlockHeight) return 'too-late'
      } catch {
        // The next look tries again.
      }
    }
    await timing.sleep(timing.pollMs)
  }
  return 'unknown'
}

/**
 * Pays a practice request: a plain SOL transfer on devnet that the person signs in the wallet.
 * No memo and no lookup tables; the app never signs for the person.
 *
 * Some wallets send the payment and never answer the app. So while the wallet is open, the app also
 * looks for the payment on the network, and takes whichever comes first. When the wallet stops without
 * a clear refusal, the app keeps looking until a payment signed for this request could no longer
 * arrive, so the person is never invited to pay twice.
 */
export async function executePracticePayment({
  account,
  client,
  getTransactionSigner,
  lamports,
  onLookingOnNetwork,
  recipient,
  timing: timingOverrides,
}: {
  account: Account
  client: SolanaClient
  getTransactionSigner: (address: Address, minContextSlot: bigint) => TransactionSendingSigner
  lamports: bigint
  /** Called when the wallet stopped without an answer and the app keeps looking on the network. */
  onLookingOnNetwork?: () => void
  recipient: string
  timing?: Partial<PaymentTiming>
}): Promise<string> {
  const timing: PaymentTiming = { ...DEFAULT_TIMING, ...timingOverrides }
  // Practice money lives on devnet only: a node on another network never gets this transfer built.
  await assertGenesis(client.rpc, 'devnet', readLimit())
  const {
    context: { slot: minContextSlot },
    value: latestBlockhash,
  } = await client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send(readLimit())
  const signer = getTransactionSigner(account.address, minContextSlot)
  const recipientAddress = address(recipient)
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (draft) => setTransactionMessageFeePayerSigner(signer, draft),
    (draft) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, draft),
    (draft) => appendTransactionMessageInstruction(transferSolInstruction(signer, recipientAddress, lamports), draft),
  )
  assertIsTransactionMessageWithSingleSendingSigner(message)

  const encoded = getCompiledTransactionMessageEncoder().encode(compileTransactionMessage(message))
  const [{ value: balance }, { value: fee }, newerThan] = await Promise.all([
    client.rpc.getBalance(signer.address, { commitment: 'confirmed' }).send(readLimit()),
    client.rpc
      .getFeeForMessage(getBase64Decoder().decode(encoded) as TransactionMessageBytesBase64, {
        commitment: 'confirmed',
      })
      .send(readLimit()),
    newestSignatureOf(client, recipientAddress),
  ])
  const needed = lamports + (fee ?? 5_000n)
  if (balance < needed) throw new NotEnoughPracticeSol(balance, needed)

  const target: PaymentTarget = { lamports, newerThan, payer: signer.address, recipient: recipientAddress }
  const watching = new AbortController()
  const fromNetwork = watchForPayment(client, target, watching.signal, timing)
  const fromWallet = signAndSendTransactionMessageWithSigners(message).then((bytes) => getBase58Decoder().decode(bytes))
  // An answer the wallet gives after the app has moved on has nowhere to go.
  fromWallet.catch(() => undefined)

  try {
    const first = await Promise.race([
      fromWallet.then(
        (signature) => ({ signature, source: 'wallet' as const }),
        (error: unknown) => ({ error, source: 'wallet-stopped' as const }),
      ),
      fromNetwork.then((signature) => ({ signature, source: 'network' as const })),
    ])
    if (first.source === 'wallet') {
      if (!first.signature) throw new Error('The wallet sent the payment but returned no signature.')
      return first.signature
    }
    if (first.source === 'network') {
      if (__DEV__) console.info('Practice payment: found on the network before the wallet answered.')
      return first.signature ?? (await fromWallet)
    }
    if (walletSentNothing(first.error)) throw first.error

    // The wallet stopped without a clear refusal: it may still have sent the payment.
    onLookingOnNetwork?.()
    const second = await Promise.race([
      fromNetwork.then((signature) => ({ signature, source: 'network' as const })),
      waitUntilTooLate(
        client,
        latestBlockhash.lastValidBlockHeight,
        timing.now() + timing.graceMs,
        watching.signal,
        timing,
      ).then((verdict) => ({ source: 'clock' as const, verdict })),
    ])
    if (second.source === 'network' && second.signature) {
      if (__DEV__) console.info('Practice payment: found on the network after the wallet stopped.')
      return second.signature
    }
    if (second.source === 'clock' && second.verdict === 'unknown') throw new PracticePaymentUnchecked(first.error)
    // One last look: the payment may have arrived since the previous one.
    watching.abort()
    const last = await lookForPayment(client, target, new Set()).catch(() => undefined)
    if (last) return last
    if (last === undefined) throw new PracticePaymentUnchecked(first.error)
    throw new PracticePaymentMissing(first.error)
  } finally {
    watching.abort()
  }
}
