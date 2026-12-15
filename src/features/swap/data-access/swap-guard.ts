import {
  type Address,
  type Base64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type ReadonlyUint8Array,
  type Signature,
} from '@solana/kit'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'
import type { SwapOrder } from '@/features/swap/data-access/swap-edge'
import {
  needsEarlierRights,
  type NetworkRun,
  readTokenRights,
  receivedAmount,
  rightsGiven,
  type ShownSwap,
  swapMismatch,
  SYSTEM_PROGRAM,
  type TokenBalanceRow,
  type TokenRights,
  walletChanges,
} from '@/features/swap/util/swap-check'
import { ownSwapCheck } from '@/features/swap/util/swap-own-check'

// The last look before the wallet. The provider builds the swap transaction, so LUNKO simulates the
// very bytes the wallet will be asked to sign through its own RPC and holds them to the screen: the
// wallet never signs what the screen did not show. A mismatch, or anything the check
// cannot read, keeps the wallet closed.

export type SwapCheckProblem = 'mismatch' | 'notEnough' | 'wouldFail' | 'unverifiable'

/** Both fees come from the same simulation, so the screen shows what will be taken. */
export type SwapCheck = { ok: true; fee: bigint; newAccountFee: bigint } | { ok: false; problem: SwapCheckProblem }

/**
 * While the wallet's next order is simulated, its last facts stay on screen so the rows do not jump.
 * They never carry over to another wallet, or to none: the check query's `placeholderData`.
 */
export function keepLastCheck(wallet: string | null) {
  return (previous: SwapCheck | undefined, previousQuery: { queryKey: readonly unknown[] } | undefined) =>
    wallet !== null && previousQuery?.queryKey.includes(wallet) ? previous : undefined
}

interface TokenBalanceAnswer {
  accountIndex: number
  mint: string
  owner?: string
  uiTokenAmount: { amount: string }
}

interface BalancesAnswer {
  fee?: bigint | number | null
  preBalances: readonly (bigint | number)[] | null
  postBalances: readonly (bigint | number)[] | null
  preTokenBalances?: readonly TokenBalanceAnswer[] | null
  postTokenBalances?: readonly TokenBalanceAnswer[] | null
  loadedAddresses?: { readonly: readonly string[]; writable: readonly string[] } | null
}

const MISMATCH: SwapCheck = { ok: false, problem: 'mismatch' }
const UNVERIFIABLE: SwapCheck = { ok: false, problem: 'unverifiable' }

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export function shownOf(order: SwapOrder): ShownSwap {
  return {
    inAmount: order.inAmount,
    inputMint: order.inputMint,
    minOutAmount: order.minOutAmount,
    outputMint: order.outputMint,
    settlesLater: order.execution === 'async',
  }
}

/** The token rows of an answer; null when any row leaves out its owner, so whose tokens moved is unknown. */
function rows(list: readonly TokenBalanceAnswer[]): TokenBalanceRow[] | null {
  const out: TokenBalanceRow[] = []
  for (const row of list) {
    if (!row.owner) return null
    out.push({
      accountIndex: row.accountIndex,
      amount: BigInt(row.uiTokenAmount.amount),
      mint: row.mint,
      owner: row.owner,
    })
  }
  return out
}

/** The balances of a simulation or a confirmed transaction; null when the answer leaves any out. */
export function networkRun(staticKeys: readonly string[], answer: BalancesAnswer): NetworkRun | null {
  const { fee, postBalances, postTokenBalances, preBalances, preTokenBalances } = answer
  if (fee === null || fee === undefined || !preBalances || !postBalances || !preTokenBalances || !postTokenBalances)
    return null
  const loaded = answer.loadedAddresses ?? { readonly: [], writable: [] }
  const keys = [...staticKeys, ...loaded.writable, ...loaded.readonly]
  if (preBalances.length !== keys.length || postBalances.length !== keys.length) return null
  const preTokens = rows(preTokenBalances)
  const postTokens = rows(postTokenBalances)
  if (!preTokens || !postTokens) return null
  return {
    fee: BigInt(fee),
    keys,
    postBalances: postBalances.map((value) => BigInt(value)),
    postTokens,
    preBalances: preBalances.map((value) => BigInt(value)),
    preTokens,
  }
}

/** Static accounts the transaction may write: writable signers first, then writable non-signers. */
export function writableStatic(message: {
  header: { numReadonlyNonSignerAccounts: number; numReadonlySignerAccounts: number; numSignerAccounts: number }
  staticAccounts: readonly Address[]
}): Address[] {
  const { header, staticAccounts } = message
  const writableSigners = header.numSignerAccounts - header.numReadonlySignerAccounts
  const firstReadonly = staticAccounts.length - header.numReadonlyNonSignerAccounts
  return staticAccounts.filter(
    (_, index) => index < writableSigners || (index >= header.numSignerAccounts && index < firstReadonly),
  )
}

function bytesOf(data: readonly [string, string] | null | undefined): ReadonlyUint8Array {
  return getBase64Encoder().encode(data ? data[0] : '')
}

// The network cannot take the fee from the wallet: it holds no SOL (or never held any).
const NO_FEE_PAYER: ReadonlySet<unknown> = new Set(['InvalidAccountForFee', 'AccountNotFound'])

function shortOfFunds(error: unknown, logs: readonly string[] | null): boolean {
  if (NO_FEE_PAYER.has(error)) return true
  const text = JSON.stringify(error, (_, part: unknown) => (typeof part === 'bigint' ? part.toString() : part)) ?? ''
  return /InsufficientFunds/.test(text) || (logs ?? []).some((line) => /insufficient (funds|lamports)/i.test(line))
}

/** Simulates the order's transaction for this wallet and holds the result to what the screen shows. */
export async function checkSwapOrder(client: SolanaClient, order: SwapOrder, wallet: Address): Promise<SwapCheck> {
  if (!order.transaction) return UNVERIFIABLE
  const message = getCompiledTransactionMessageDecoder().decode(
    getTransactionDecoder().decode(getBase64Encoder().encode(order.transaction)).messageBytes,
  )
  // First the phone's own look at the bytes, with no server in it; then the simulation through Edge. A message
  // whose instructions this app cannot read is not passed.
  if (!('instructions' in message)) return UNVERIFIABLE
  const own = ownSwapCheck(message, wallet, order.submit === 'edge')
  if (own === 'not_signer') return UNVERIFIABLE
  if (own !== null) return MISMATCH
  const watched = writableStatic(message)
  // The wallet pays the fee and signs: a transaction that does not write to it is not this person's swap.
  if (!watched.includes(wallet)) return UNVERIFIABLE
  const { value } = await client.rpc
    .simulateTransaction(order.transaction as Base64EncodedWireTransaction, {
      accounts: { addresses: watched, encoding: 'base64' },
      commitment: 'confirmed',
      encoding: 'base64',
      replaceRecentBlockhash: true,
      sigVerify: false,
    })
    .send()
  if (value.err) return { ok: false, problem: shortOfFunds(value.err, value.logs) ? 'notEnough' : 'wouldFail' }
  const run = networkRun(message.staticAccounts, value)
  if (!run) return UNVERIFIABLE
  const changes = walletChanges(run, wallet)
  if (swapMismatch(shownOf(order), changes)) return MISMATCH

  const after = new Map(watched.map((key, index) => [key as string, value.accounts[index] ?? null]))
  // Nobody may take the wallet itself: it stays a plain System Program account with no data.
  const walletAfter = after.get(wallet)
  if (walletAfter && (walletAfter.owner !== SYSTEM_PROGRAM || bytesOf(walletAfter.data).length > 0)) return MISMATCH

  // Every token account of the wallet the transaction may write must be one whose new state was read.
  const loadedWritable = new Set<string>(value.loadedAddresses?.writable ?? [])
  const rightsAfter = new Map<string, TokenRights | null>()
  for (const index of changes.tokenAccounts) {
    const key = run.keys[index] ?? ''
    if (loadedWritable.has(key)) return UNVERIFIABLE
    if (after.has(key)) rightsAfter.set(key, readTokenRights(bytesOf(after.get(key)?.data)))
  }
  // A delegate or a close authority may predate this swap: only a new one is someone else's new right.
  const earlierNeeded = [...rightsAfter].filter(([, rights]) => needsEarlierRights(wallet, rights)).map(([key]) => key)
  const rightsBefore = new Map<string, TokenRights | null>()
  if (earlierNeeded.length > 0) {
    const { value: earlier } = await client.rpc
      .getMultipleAccounts(earlierNeeded as Address[], { commitment: 'confirmed', encoding: 'base64' })
      .send()
    earlierNeeded.forEach((key, index) => {
      const account = earlier[index]
      rightsBefore.set(key, account ? readTokenRights(bytesOf(account.data)) : null)
    })
  }
  for (const [key, rights] of rightsAfter) {
    if (rightsGiven(wallet, rightsBefore.get(key) ?? null, rights)) return MISMATCH
  }
  return { fee: changes.fee, newAccountFee: changes.newAccountFee, ok: true }
}

export type SwapGate =
  | { kind: 'sign'; order: SwapOrder }
  | { kind: 'changed'; order: SwapOrder; check: SwapCheck }
  | { kind: 'blocked'; problem: SwapCheckProblem }

/**
 * Right before the wallet opens. The order to sign — a fresh one when the shown one is old — is
 * simulated now; it reaches the wallet only when it checks out and is no worse than the screen: the
 * same amount, at least the same "At least", no higher fee and no larger new account fee. Otherwise the
 * screen shows the new terms first, or says why the wallet stays closed.
 */
export async function gateSwap({
  client,
  fetchFresh,
  shown,
  shownCheck,
  stale,
  wallet,
}: {
  client: SolanaClient
  fetchFresh: () => Promise<SwapOrder>
  shown: SwapOrder
  shownCheck: { fee: bigint; newAccountFee: bigint }
  stale: boolean
  wallet: Address
}): Promise<SwapGate> {
  const order = stale || !shown.transaction ? await fetchFresh() : shown
  if (order.inputMint !== shown.inputMint || order.outputMint !== shown.outputMint || order.inAmount !== shown.inAmount)
    return { kind: 'blocked', problem: 'mismatch' }
  const check = await checkSwapOrder(client, order, wallet)
  if (!check.ok) return { kind: 'blocked', problem: check.problem }
  const worse =
    order.minOutAmount < shown.minOutAmount ||
    check.fee > shownCheck.fee ||
    check.newAccountFee > shownCheck.newAccountFee
  return worse ? { check, kind: 'changed', order } : { kind: 'sign', order }
}

/** What a confirmed swap brought the wallet, read from the transaction; null when it cannot be read. */
export async function readReceived(
  client: SolanaClient,
  signature: string,
  order: SwapOrder,
  wallet: Address,
): Promise<bigint | null> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const answer = await client.rpc
      .getTransaction(signature as Signature, {
        commitment: 'confirmed',
        encoding: 'json',
        maxSupportedTransactionVersion: 0,
      })
      .send()
    if (answer?.meta) {
      if (answer.meta.err) return null
      const run = networkRun(answer.transaction.message.accountKeys, answer.meta)
      return run ? receivedAmount(order.outputMint, walletChanges(run, wallet)) : null
    }
    await sleep(1_000)
  }
  return null
}
