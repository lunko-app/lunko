import { getAddressDecoder, getU32Decoder, getU64Decoder, type ReadonlyUint8Array } from '@solana/kit'

import { SOL_MINT } from '@/features/swap/util/swap-sides'

// What a swap does to the person's wallet, read from the network's own answer: a simulation before the
// wallet opens, or the confirmed transaction afterwards. The provider builds the swap transaction, and
// LUNKO never lets the wallet sign what the screen did not show (M-07, A-06): the asset given goes down
// no more than shown, the asset received goes up at least by "At least", no other asset of the wallet
// goes down, a new token account costs no more than opening one does, the network fee is one a swap
// pays, and nobody else gets a right over the wallet or its token accounts.

/** Lamports a check lets pass unexplained: the network rounds its fee, this is never a cost. */
export const SOL_SLACK = 1_000n

/**
 * The most one new token account of the wallet may cost. Opening one takes the network's rent for
 * its size (165 bytes: 754,475 lamports on mainnet in December 2026, 2,039,280 before the rent cut),
 * a little more with token extensions; anything above 0.01 SOL is not that fee.
 */
export const NEW_ACCOUNT_FEE_CAP = 10_000_000n

/**
 * The most all new token accounts of one swap may cost together. A route through a middle token opens
 * two or three at that rent each; many accounts each just under the cap for one would otherwise
 * show SOL parked in them as the fee for opening them.
 */
export const NEW_ACCOUNTS_FEE_CAP = 20_000_000n

/**
 * The most the network fee of one swap may be. A swap pays 5,000 lamports a signature and a priority
 * fee; anything above 0.01 SOL is not that fee.
 */
export const NETWORK_FEE_CAP = 10_000_000n

export const SYSTEM_PROGRAM = '11111111111111111111111111111111'

export interface TokenBalanceRow {
  accountIndex: number
  mint: string
  owner: string
  amount: bigint
}

/** The network's account of one transaction: the keys it touches and the balances before and after. */
export interface NetworkRun {
  /** Static keys, then keys loaded from lookup tables: writable first, then read-only. */
  keys: string[]
  preBalances: bigint[]
  postBalances: bigint[]
  preTokens: TokenBalanceRow[]
  postTokens: TokenBalanceRow[]
  fee: bigint
}

export interface WalletChanges {
  /** SOL the wallet can spend, wrapped SOL included: after minus before. */
  sol: bigint
  /** Every other token of the wallet by mint, in its smallest units: after minus before. */
  tokens: Map<string, bigint>
  /** Lamports put into the wallet's own new token accounts: what the network takes to open them. */
  newAccountFee: bigint
  /** The most lamports put into any one of those new accounts. */
  largestNewAccountFee: bigint
  /** Lamports back from the wallet's own token accounts that the transaction closed. */
  refunds: bigint
  fee: bigint
  /** Positions in `keys` of the wallet's token accounts. */
  tokenAccounts: number[]
}

function add(totals: Map<string, bigint>, mint: string, change: bigint) {
  totals.set(mint, (totals.get(mint) ?? 0n) + change)
}

export function walletChanges(run: NetworkRun, wallet: string): WalletChanges {
  const own = (rows: TokenBalanceRow[]) =>
    new Map(rows.filter((row) => row.owner === wallet).map((row) => [row.accountIndex, row]))
  const before = own(run.preTokens)
  const after = own(run.postTokens)
  const at = run.keys.indexOf(wallet)
  const totals = new Map<string, bigint>()
  let newAccountFee = 0n
  let largestNewAccountFee = 0n
  let refunds = 0n
  const tokenAccounts = [...new Set([...before.keys(), ...after.keys()])]
  for (const index of tokenAccounts) {
    const pre = before.get(index)
    const post = after.get(index)
    // An account that left the wallet counts as gone: its tokens are no longer the person's.
    if (pre) add(totals, pre.mint, -pre.amount)
    if (post) add(totals, post.mint, post.amount)
    const lamportsBefore = run.preBalances[index] ?? 0n
    const lamportsAfter = run.postBalances[index] ?? 0n
    // Wrapped SOL is counted once, as SOL; the rest of a new token account's lamports opened it.
    if (post && lamportsBefore === 0n && lamportsAfter > 0n) {
      const opening = lamportsAfter - (post.mint === SOL_MINT ? post.amount : 0n)
      newAccountFee += opening
      if (opening > largestNewAccountFee) largestNewAccountFee = opening
    }
    if (pre && lamportsBefore > 0n && lamportsAfter === 0n)
      refunds += lamportsBefore - (pre.mint === SOL_MINT ? pre.amount : 0n)
  }
  const wrapped = totals.get(SOL_MINT) ?? 0n
  totals.delete(SOL_MINT)
  const lamports = at >= 0 ? (run.postBalances[at] ?? 0n) - (run.preBalances[at] ?? 0n) : 0n
  return {
    fee: run.fee,
    largestNewAccountFee,
    newAccountFee,
    refunds,
    sol: lamports + wrapped,
    tokenAccounts,
    tokens: totals,
  }
}

/** What the screen showed before the wallet. */
export interface ShownSwap {
  inputMint: string
  outputMint: string
  inAmount: bigint
  minOutAmount: bigint
  /** A stock order settles later: what it brings is not part of this transaction. */
  settlesLater: boolean
}

export type SwapMismatch = 'gives_more' | 'gets_less' | 'takes_other' | 'costs_more'

/** Null when the transaction does to the wallet what the screen showed; otherwise what differs. */
export function swapMismatch(shown: ShownSwap, changes: WalletChanges): SwapMismatch | null {
  // SOL parked in new token accounts of the wallet would show up as the fee for opening them, and a fee
  // no swap pays would leave the wallet as if it were the network's.
  if (
    changes.fee > NETWORK_FEE_CAP ||
    changes.largestNewAccountFee > NEW_ACCOUNT_FEE_CAP ||
    changes.newAccountFee > NEW_ACCOUNTS_FEE_CAP
  )
    return 'costs_more'
  const give = shown.inputMint
  const get = shown.outputMint
  const checksGet = !shown.settlesLater
  for (const [mint, change] of changes.tokens) {
    if (mint === give) {
      if (change < -shown.inAmount) return 'gives_more'
    } else if (mint === get && checksGet) {
      if (change < shown.minOutAmount) return 'gets_less'
    } else if (change < 0n) {
      return 'takes_other'
    }
  }
  if (get !== SOL_MINT && checksGet && !changes.tokens.has(get)) return 'gets_less'
  // SOL may leave as the amount given, the fee and the new account fee shown; refunds of the wallet's own
  // closed accounts are its own money back and never pay for anything else.
  const given = give === SOL_MINT ? shown.inAmount : 0n
  const got = get === SOL_MINT && checksGet ? shown.minOutAmount : 0n
  if (changes.sol - changes.refunds + SOL_SLACK < got - given - changes.fee - changes.newAccountFee) {
    return give === SOL_MINT ? 'gives_more' : get === SOL_MINT ? 'gets_less' : 'takes_other'
  }
  return null
}

/** How much of the bought asset reached the wallet; null when the network's answer does not show it. */
export function receivedAmount(outputMint: string, changes: WalletChanges): bigint | null {
  const received =
    outputMint === SOL_MINT
      ? changes.sol - changes.refunds + changes.fee + changes.newAccountFee
      : (changes.tokens.get(outputMint) ?? 0n)
  return received > 0n ? received : null
}

/** A token with a scaled amount pays out raw units below its quote; this puts them in the quote's terms. */
export function scaledAmount(raw: bigint, multiplier: number | null): bigint {
  if (multiplier === null || !Number.isFinite(multiplier) || multiplier <= 0 || multiplier === 1) return raw
  return BigInt(Math.floor(Number(raw) * multiplier))
}

/** A scaled payout rounds by a couple of units; anything short of that is not the swap that was shown. */
export function receivedEnough(received: bigint, atLeast: bigint): boolean {
  const slack = atLeast / 10_000n > 2n ? atLeast / 10_000n : 2n
  return received + slack >= atLeast
}

/** The parts of a token account that decide who can move its tokens or close it. */
export interface TokenRights {
  owner: string
  delegate: string | null
  delegatedAmount: bigint
  closeAuthority: string | null
}

/** Reads a token account (the first 165 bytes are the same in both token programs). */
export function readTokenRights(data: ReadonlyUint8Array): TokenRights | null {
  if (data.length < 165) return null
  const key = getAddressDecoder()
  const u32 = getU32Decoder()
  return {
    closeAuthority: u32.decode(data, 129) === 1 ? key.decode(data, 133) : null,
    delegate: u32.decode(data, 72) === 1 ? key.decode(data, 76) : null,
    delegatedAmount: getU64Decoder().decode(data, 121),
    owner: key.decode(data, 32),
  }
}

/** True when someone else gains a right over a token account of the wallet, though no balance moves yet. */
export function rightsGiven(wallet: string, before: TokenRights | null, after: TokenRights | null): boolean {
  if (!after) return false
  if (after.owner !== wallet) return true
  if (
    after.delegate !== null &&
    (after.delegate !== before?.delegate || after.delegatedAmount > (before?.delegatedAmount ?? 0n))
  )
    return true
  return (
    after.closeAuthority !== null && after.closeAuthority !== wallet && after.closeAuthority !== before?.closeAuthority
  )
}

/** True when only the account's earlier state can tell whether its delegate or close authority is new. */
export function needsEarlierRights(wallet: string, after: TokenRights | null): boolean {
  if (!after || after.owner !== wallet) return false
  return after.delegate !== null || (after.closeAuthority !== null && after.closeAuthority !== wallet)
}
