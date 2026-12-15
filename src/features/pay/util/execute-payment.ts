import {
  address,
  type Address,
  appendTransactionMessageInstructions,
  assertIsTransactionMessageWithSingleSendingSigner,
  compileTransaction,
  compileTransactionMessage,
  createNoopSigner,
  createTransactionMessage,
  getBase58Decoder,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageEncoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signAndSendTransactionMessageWithSigners,
  signature as toSignature,
  type TransactionMessageBytesBase64,
  type TransactionSendingSigner,
  type TransactionSigner,
} from '@solana/kit'
import type { Account } from '@/adapters/wallet'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'
import { assertGenesis, genesisNetworkOf } from '@/features/cluster/data-access/genesis'
import {
  walletErrorCode,
  WALLET_AUTHORIZATION_FAILED,
  WALLET_NOT_SIGNED,
} from '@/features/chats/util/execute-practice-payment'

import { paysRequest, readChainTransfer } from './chain-transfer'
import { type PayRequest, toBaseUnits } from './pay-request'
import {
  findAssociatedTokenAddress,
  type PaymentAsset,
  paymentInstructions,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from './payment-instructions'
import { readLimit } from './read-limit'

/** Rent-exempt size of a token account: the payer funds it when the recipient has none yet. */
const TOKEN_ACCOUNT_SIZE = 165n

export class NotEnoughFunds extends Error {
  constructor(
    readonly currency: string,
    readonly balance: bigint,
    readonly needed: bigint,
    readonly decimals: number,
  ) {
    super(`Not enough ${currency} for this payment.`)
  }
}

export class UnsupportedToken extends Error {
  constructor() {
    super('This token cannot be paid from LUNKO.')
  }
}

/** The wallet stopped without an answer, and the payment did not reach the network before it could no longer arrive. */
export class PaymentMissing extends Error {
  constructor(readonly walletError: unknown) {
    super('The wallet stopped without an answer and the payment did not reach the network.')
  }
}

/** The wallet stopped without an answer, and the app could not reach the network to learn what happened. */
export class PaymentUnchecked extends Error {
  constructor(readonly walletError: unknown) {
    super('The wallet stopped without an answer and the app could not check the network.')
  }
}

/** Saved before the wallet opens, so that a restart never invites a second payment. */
export interface PendingPayment {
  requestId: string
  reference: string
  payer: string
  lastValidBlockHeight: string
  createdAt: number
}

export interface PendingPayments {
  get(requestId: string): PendingPayment | undefined
  set(pending: PendingPayment): void
  clear(requestId: string): void
}

export interface PaymentTiming {
  pollMs: number
  graceMs: number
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

function walletSentNothing(error: unknown): boolean {
  const code = walletErrorCode(error)
  return code === WALLET_NOT_SIGNED || code === WALLET_AUTHORIZATION_FAILED || code === 'ERROR_WALLET_NOT_FOUND'
}

/**
 * What MWA reports while it opens the session, before any request reaches the wallet: the wallet never
 * opened its side of the connection, the connection timed out, or the person left the wallet before the
 * session began. Nothing can have been signed then. Once the session is open, a wallet that closes or goes
 * silent may already hold the transaction, and the app keeps looking for it on the network.
 */
const SESSION_NEVER_OPENED = [
  'LocalAssociationScenario$ConnectionFailedException',
  'Timed out waiting for local association to be ready',
  'Session not established',
]

export function walletNeverConnected(error: unknown): boolean {
  const code = walletErrorCode(error)
  const text = `${typeof code === 'string' ? code : ''} ${error instanceof Error ? error.message : String(error)}`
  return SESSION_NEVER_OPENED.some((mark) => text.includes(mark))
}

/** SOL, or a token whose decimals and program are read from its mint at run time. */
export async function resolvePaymentAsset(
  client: SolanaClient,
  request: PayRequest,
): Promise<PaymentAsset & { decimals: number }> {
  if (request.mint === null) return { decimals: 9, kind: 'sol' }
  const { value } = await client.rpc
    .getAccountInfo(request.mint, { commitment: 'confirmed', encoding: 'jsonParsed' })
    .send(readLimit())
  const data = value?.data as { parsed?: { type?: string; info?: { decimals?: unknown } } } | undefined
  const decimals = data?.parsed?.info?.decimals
  const program = value?.owner
  if (data?.parsed?.type !== 'mint' || typeof decimals !== 'number') throw new UnsupportedToken()
  if (program !== TOKEN_PROGRAM && program !== TOKEN_2022_PROGRAM) throw new UnsupportedToken()
  return { decimals, kind: 'token', mint: request.mint, tokenProgram: program }
}

/** One look at the chain for a payment of this request: transactions that carry its reference key. */
export async function findPaymentByReference(
  client: SolanaClient,
  request: PayRequest,
  units: bigint,
  payer?: string,
): Promise<string | null> {
  const found = await client.rpc
    .getSignaturesForAddress(address(request.reference), { commitment: 'confirmed', limit: 10 })
    .send(readLimit())
  for (const { err, signature } of found) {
    if (err) continue
    const transfer = await readChainTransfer(client, signature)
    if (transfer.status !== 'confirmed') continue
    if (paysRequest(transfer, { amount: units, mint: request.mint, payer, recipient: request.recipient }))
      return signature
  }
  return null
}

async function watchForPayment(
  look: () => Promise<string | null>,
  stop: AbortSignal,
  timing: PaymentTiming,
): Promise<string | null> {
  while (!stop.aborted) {
    await timing.sleep(timing.pollMs)
    if (stop.aborted) break
    try {
      const found = await look()
      if (found) return found
    } catch {
      // The next look tries again.
    }
  }
  return null
}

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
        if (height > lastValidBlockHeight + EXPIRY_MARGIN_BLOCKS) return 'too-late'
      } catch {
        // The next look tries again.
      }
    }
    await timing.sleep(timing.pollMs)
  }
  if (stop.aborted) return 'unknown'
  // Android may pause the app while the wallet is in front, and the whole window can pass without one look.
  try {
    const height = await client.rpc.getBlockHeight({ commitment: 'confirmed' }).send(readLimit())
    if (height > lastValidBlockHeight + EXPIRY_MARGIN_BLOCKS) return 'too-late'
  } catch {
    // Still unknown: the network cannot be reached.
  }
  return 'unknown'
}

async function checkFunds(
  client: SolanaClient,
  payer: Address,
  request: PayRequest,
  asset: PaymentAsset & { decimals: number },
  units: bigint,
  fee: bigint,
) {
  const { value: lamports } = await client.rpc.getBalance(payer, { commitment: 'confirmed' }).send(readLimit())
  if (asset.kind === 'sol') {
    if (lamports < units + fee) throw new NotEnoughFunds('SOL', lamports, units + fee, 9)
    return
  }
  const [source, destination] = await Promise.all([
    findAssociatedTokenAddress(payer, asset.mint, asset.tokenProgram),
    findAssociatedTokenAddress(request.recipient, asset.mint, asset.tokenProgram),
  ])
  const [sourceBalance, destinationAccount] = await Promise.all([
    client.rpc
      .getTokenAccountBalance(source, { commitment: 'confirmed' })
      .send(readLimit())
      .then(({ value }) => BigInt(value.amount))
      .catch(() => 0n),
    client.rpc.getAccountInfo(destination, { commitment: 'confirmed', encoding: 'base64' }).send(readLimit()),
  ])
  if (sourceBalance < units) throw new NotEnoughFunds(request.currency, sourceBalance, units, asset.decimals)
  const rent = destinationAccount.value
    ? 0n
    : await client.rpc
        .getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SIZE, { commitment: 'confirmed' })
        .send(readLimit())
  if (lamports < fee + rent) throw new NotEnoughFunds('SOL', lamports, fee + rent, 9)
}

/**
 * Pays a Verified request: the person signs and sends in the wallet; the app never signs for them.
 * The wallet's sign-and-send is the one method every wallet must offer, so no optional capability is
 * needed.
 *
 * Some wallets send the payment and never answer the app. So while the wallet is open the app also
 * looks for the request's reference on the chain and takes whichever comes first; when the wallet
 * stops without a clear refusal, it keeps looking until a payment signed now could no longer arrive.
 */
type Blockhash = Parameters<typeof setTransactionMessageLifetimeUsingBlockhash>[0]

/** The payment as the wallet will see it: compute budget, create-ATA-idempotent, TransferChecked. */
async function paymentMessage(
  signer: TransactionSigner,
  latestBlockhash: Blockhash,
  request: PayRequest,
  asset: PaymentAsset,
  units: bigint,
) {
  const instructions = await paymentInstructions({
    amount: units,
    asset,
    payer: signer,
    recipient: request.recipient,
    references: [request.reference],
  })
  return pipe(
    createTransactionMessage({ version: 0 }),
    (draft) => setTransactionMessageFeePayerSigner(signer, draft),
    (draft) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, draft),
    (draft) => appendTransactionMessageInstructions(instructions, draft),
  )
}

async function messageFee(client: SolanaClient, message: Parameters<typeof compileTransactionMessage>[0]) {
  const encoded = getCompiledTransactionMessageEncoder().encode(compileTransactionMessage(message))
  const { value: fee } = await client.rpc
    .getFeeForMessage(getBase64Decoder().decode(encoded) as TransactionMessageBytesBase64, { commitment: 'confirmed' })
    .send(readLimit())
  return fee ?? 10_000n
}

export interface PaymentQuote {
  /** Base units of the requested asset. */
  units: bigint
  decimals: number
  /** The network fee in lamports, before signing. */
  feeLamports: bigint
  /** Lamports the payer adds to open the recipient's token account; 0 when it exists or for SOL. */
  accountLamports: bigint
  /** Set when the payer's wallet cannot cover the payment and its fee. */
  notEnough: NotEnoughFunds | null
  /** The network's reason when the simulated payment fails; kept for the device log only. */
  simulationError: string | null
}

/**
 * What the payment will cost and whether it would go through, before the wallet opens: the same
 * transaction as the real one, simulated without a signature.
 */
export async function quotePayment(client: SolanaClient, request: PayRequest, payer: Address): Promise<PaymentQuote> {
  const asset = await resolvePaymentAsset(client, request)
  const units = toBaseUnits(request.amount, asset.decimals)
  if (units === null) throw new UnsupportedToken()
  const { value: latestBlockhash } = await client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send(readLimit())
  const message = await paymentMessage(createNoopSigner(payer), latestBlockhash, request, asset, units)
  const feeLamports = await messageFee(client, message)

  let accountLamports = 0n
  if (asset.kind === 'token') {
    const destination = await findAssociatedTokenAddress(request.recipient, asset.mint, asset.tokenProgram)
    const { value } = await client.rpc
      .getAccountInfo(destination, { commitment: 'confirmed', encoding: 'base64' })
      .send(readLimit())
    if (!value) {
      accountLamports = await client.rpc
        .getMinimumBalanceForRentExemption(TOKEN_ACCOUNT_SIZE, { commitment: 'confirmed' })
        .send(readLimit())
    }
  }

  let notEnough: NotEnoughFunds | null = null
  try {
    await checkFunds(client, payer, request, asset, units, feeLamports)
  } catch (error) {
    if (!(error instanceof NotEnoughFunds)) throw error
    notEnough = error
  }

  let simulationError: string | null = null
  if (!notEnough) {
    const wire = getBase64EncodedWireTransaction(compileTransaction(message))
    const { value } = await client.rpc
      .simulateTransaction(wire, {
        commitment: 'confirmed',
        encoding: 'base64',
        replaceRecentBlockhash: true,
        sigVerify: false,
      })
      .send(readLimit())
    if (value.err)
      simulationError = JSON.stringify(value.err, (_, part) => (typeof part === 'bigint' ? part.toString() : part))
  }
  return { accountLamports, decimals: asset.decimals, feeLamports, notEnough, simulationError, units }
}

export async function executePayment({
  account,
  client,
  getTransactionSigner,
  onLookingOnNetwork,
  pending,
  request,
  timing: timingOverrides,
}: {
  account: Account
  client: SolanaClient
  getTransactionSigner: (address: Address, minContextSlot: bigint) => TransactionSendingSigner
  onLookingOnNetwork?: () => void
  pending: PendingPayments
  request: PayRequest
  timing?: Partial<PaymentTiming>
}): Promise<string> {
  const timing: PaymentTiming = { ...DEFAULT_TIMING, ...timingOverrides }
  const asset = await resolvePaymentAsset(client, request)
  const units = toBaseUnits(request.amount, asset.decimals)
  if (units === null) throw new UnsupportedToken()
  // The node must be on the request's own network before anything is built for the wallet.
  await assertGenesis(client.rpc, genesisNetworkOf(request.cluster), readLimit())

  const {
    context: { slot: minContextSlot },
    value: latestBlockhash,
  } = await client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send(readLimit())
  const signer = getTransactionSigner(account.address, minContextSlot)
  const message = await paymentMessage(signer, latestBlockhash, request, asset, units)
  assertIsTransactionMessageWithSingleSendingSigner(message)

  const fee = await messageFee(client, message)
  await checkFunds(client, signer.address, request, asset, units, fee)

  const look = () => findPaymentByReference(client, request, units, signer.address)
  pending.set({
    createdAt: timing.now(),
    lastValidBlockHeight: latestBlockhash.lastValidBlockHeight.toString(),
    payer: signer.address,
    reference: request.reference,
    requestId: request.requestId,
  })

  const watching = new AbortController()
  const fromNetwork = watchForPayment(look, watching.signal, timing)
  const fromWallet = signAndSendTransactionMessageWithSigners(message).then((bytes) => getBase58Decoder().decode(bytes))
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
    if (first.source === 'network') return first.signature ?? (await fromWallet)
    if (walletSentNothing(first.error) || walletNeverConnected(first.error)) {
      pending.clear(request.requestId)
      throw first.error
    }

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
    if (second.source === 'network' && second.signature) return second.signature
    if (second.source === 'clock' && second.verdict === 'unknown') throw new PaymentUnchecked(first.error)
    watching.abort()
    const last = await look().catch(() => undefined)
    if (last) return last
    if (last === undefined) throw new PaymentUnchecked(first.error)
    pending.clear(request.requestId)
    throw new PaymentMissing(first.error)
  } finally {
    watching.abort()
  }
}

/**
 * Blocks past the last valid height before a missing payment counts as never arriving (about 13 s).
 * The height and the status come from two requests that Edge may serve from different nodes: a node
 * a few blocks behind may not yet show a payment that landed just before the last valid height, and
 * calling it unpaid then invites a second payment.
 */
export const EXPIRY_MARGIN_BLOCKS = 32n

/** What the chain says about a signature the wallet returned, once the usual wait is over. */
export type SignatureVerdict = 'confirmed' | 'failed' | 'expired' | 'waiting'

/**
 * A signature the wallet returned but the network has not confirmed. It can still land until the
 * block height passes the payment's last valid height, and never after: then nothing
 * was paid, counted with EXPIRY_MARGIN_BLOCKS to spare. The height is read before the status, so a
 * payment that lands between the two reads is still found. Without the height the answer stays
 * 'waiting'.
 */
export async function settleSignature(
  client: SolanaClient,
  sent: string,
  lastValidBlockHeight: bigint | null,
): Promise<SignatureVerdict> {
  const height = await client.rpc.getBlockHeight({ commitment: 'confirmed' }).send(readLimit())
  const {
    value: [status],
  } = await client.rpc.getSignatureStatuses([toSignature(sent)], { searchTransactionHistory: true }).send(readLimit())
  if (status?.err) return 'failed'
  if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return 'confirmed'
  if (!status && lastValidBlockHeight !== null && height > lastValidBlockHeight + EXPIRY_MARGIN_BLOCKS) {
    return 'expired'
  }
  return 'waiting'
}

/**
 * After a restart: a payment that was waiting for the wallet either reached the chain (its
 * signature) or can no longer arrive (null, and the record is cleared), or the answer is not known
 * yet ('waiting').
 */
export async function reconcilePendingPayment(
  client: SolanaClient,
  request: PayRequest,
  pending: PendingPayments,
): Promise<string | null | 'waiting'> {
  const record = pending.get(request.requestId)
  if (!record) return null
  const asset = await resolvePaymentAsset(client, request)
  const units = toBaseUnits(request.amount, asset.decimals)
  if (units === null) return null
  // The height is read first: when it is already past, nothing signed then can land after this look.
  const height = await client.rpc.getBlockHeight({ commitment: 'confirmed' }).send(readLimit())
  const found = await findPaymentByReference(client, request, units, record.payer)
  if (found) return found
  if (height > BigInt(record.lastValidBlockHeight)) {
    pending.clear(request.requestId)
    return null
  }
  return 'waiting'
}
