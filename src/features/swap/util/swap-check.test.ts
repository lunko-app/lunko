import { describe, expect, it } from '@jest/globals'
import { getAddressEncoder, getU32Encoder, getU64Encoder } from '@solana/kit'

import {
  NETWORK_FEE_CAP,
  NEW_ACCOUNT_FEE_CAP,
  NEW_ACCOUNTS_FEE_CAP,
  type NetworkRun,
  readTokenRights,
  receivedAmount,
  receivedEnough,
  rightsGiven,
  scaledAmount,
  type ShownSwap,
  swapMismatch,
  walletChanges,
} from './swap-check'

// The balances below are real simulations of DFlow orders for a public wallet (07.12): SOL to USDC,
// USDC to a tokenized NVIDIA stock in a new token account, and a stock order that settles later.

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const OTHER = '8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj'
const SOL = 'So11111111111111111111111111111111111111112'
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const NVDAX = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'

const keys = (count: number) => [WALLET, ...Array.from({ length: count - 1 }, (_, index) => `key${index + 1}`)]

/** SOL to USDC: the wallet's empty wrapped-SOL account is closed and its lamports come back. */
function solToUsdc(): NetworkRun {
  return {
    fee: 5_241n,
    keys: keys(6),
    postBalances: [9_300_003_424_492_044n, 0n, 2_039_310n, 4_115_651_329_802n, 2_112_589n, 1n],
    postTokens: [
      { accountIndex: 2, amount: 1_190_092_997n, mint: USDC, owner: WALLET },
      { accountIndex: 3, amount: 4_115_631_852_620n, mint: SOL, owner: OTHER },
    ],
    preBalances: [9_300_003_432_458_004n, 2_039_280n, 2_039_310n, 4_115_641_329_802n, 2_112_589n, 1n],
    preTokens: [
      { accountIndex: 1, amount: 0n, mint: SOL, owner: WALLET },
      { accountIndex: 2, amount: 1_189_486_270n, mint: USDC, owner: WALLET },
      { accountIndex: 3, amount: 4_115_621_852_620n, mint: SOL, owner: OTHER },
    ],
  }
}

/** USDC to a tokenized stock: the network takes its fee for the wallet's new token account. */
function usdcToStock(): NetworkRun {
  return {
    fee: 6_666n,
    keys: keys(4),
    postBalances: [9_300_003_430_891_778n, 1_559_560n, 2_039_310n, 1n],
    postTokens: [
      { accountIndex: 1, amount: 3_609_445n, mint: NVDAX, owner: WALLET },
      { accountIndex: 2, amount: 1_184_486_270n, mint: USDC, owner: WALLET },
    ],
    preBalances: [9_300_003_432_458_004n, 0n, 2_039_310n, 1n],
    preTokens: [{ accountIndex: 2, amount: 1_189_486_270n, mint: USDC, owner: WALLET }],
  }
}

const SOL_TO_USDC: ShownSwap = {
  inAmount: 10_000_000n,
  inputMint: SOL,
  minOutAmount: 605_514n,
  outputMint: USDC,
  settlesLater: false,
}
const USDC_TO_STOCK: ShownSwap = {
  inAmount: 5_000_000n,
  inputMint: USDC,
  minOutAmount: 3_591_398n,
  outputMint: NVDAX,
  settlesLater: false,
}

describe('walletChanges', () => {
  it('counts wrapped SOL as SOL and a closed account’s lamports as a refund', () => {
    const changes = walletChanges(solToUsdc(), WALLET)
    expect(changes.sol).toBe(-7_965_960n)
    expect(changes.refunds).toBe(2_039_280n)
    expect(changes.newAccountFee).toBe(0n)
    expect(changes.fee).toBe(5_241n)
    expect([...changes.tokens]).toEqual([[USDC, 606_727n]])
  })

  it('counts the lamports of a new token account of the wallet as its fee', () => {
    const changes = walletChanges(usdcToStock(), WALLET)
    expect(changes.newAccountFee).toBe(1_559_560n)
    expect(changes.sol).toBe(-1_566_226n)
    expect(changes.tokens.get(NVDAX)).toBe(3_609_445n)
    expect(changes.tokens.get(USDC)).toBe(-5_000_000n)
  })

  it('ignores token accounts of other owners', () => {
    expect(walletChanges(solToUsdc(), WALLET).tokens.has(SOL)).toBe(false)
  })
})

describe('swapMismatch', () => {
  it('passes the real swaps as shown', () => {
    expect(swapMismatch(SOL_TO_USDC, walletChanges(solToUsdc(), WALLET))).toBeNull()
    expect(swapMismatch(USDC_TO_STOCK, walletChanges(usdcToStock(), WALLET))).toBeNull()
  })

  it('passes a stock order that settles later, one lamport of fee rounding included', () => {
    const run: NetworkRun = {
      fee: 51_755n,
      keys: keys(3),
      postBalances: [9_300_003_430_846_688n, 1_559_560n, 2_039_310n],
      postTokens: [
        { accountIndex: 1, amount: 36_139n, mint: 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv', owner: WALLET },
        { accountIndex: 2, amount: 1_184_486_270n, mint: USDC, owner: WALLET },
      ],
      preBalances: [9_300_003_432_458_004n, 0n, 2_039_310n],
      preTokens: [{ accountIndex: 2, amount: 1_189_486_270n, mint: USDC, owner: WALLET }],
    }
    const shown: ShownSwap = {
      inAmount: 5_000_000n,
      inputMint: USDC,
      minOutAmount: 36_180n,
      outputMint: 'NVDAVuiB7hwd3m5Wa1JuHNovPaPG6BH1QNztbKFxNjv',
      settlesLater: true,
    }
    expect(swapMismatch(shown, walletChanges(run, WALLET))).toBeNull()
  })

  it('stops a swap that gives more than shown', () => {
    const run = usdcToStock()
    run.postTokens[1] = { accountIndex: 2, amount: 1_183_486_270n, mint: USDC, owner: WALLET }
    expect(swapMismatch(USDC_TO_STOCK, walletChanges(run, WALLET))).toBe('gives_more')
  })

  it('stops a swap that brings less than "At least"', () => {
    const run = usdcToStock()
    run.postTokens[0] = { accountIndex: 1, amount: 3_591_397n, mint: NVDAX, owner: WALLET }
    expect(swapMismatch(USDC_TO_STOCK, walletChanges(run, WALLET))).toBe('gets_less')
  })

  it('stops a swap that sends the bought tokens to someone else', () => {
    const run = usdcToStock()
    run.postTokens[0] = { accountIndex: 1, amount: 3_609_445n, mint: NVDAX, owner: OTHER }
    expect(swapMismatch(USDC_TO_STOCK, walletChanges(run, WALLET))).toBe('gets_less')
  })

  it('stops a swap that takes another token of the wallet', () => {
    const run = solToUsdc()
    run.keys.push('bonkAccount')
    run.preBalances.push(2_039_280n)
    run.postBalances.push(2_039_280n)
    run.preTokens.push({ accountIndex: 6, amount: 1_000_000n, mint: BONK, owner: WALLET })
    run.postTokens.push({ accountIndex: 6, amount: 1n, mint: BONK, owner: WALLET })
    expect(swapMismatch(SOL_TO_USDC, walletChanges(run, WALLET))).toBe('takes_other')
  })

  it('stops a swap that hands a token account of the wallet to someone else', () => {
    const run = solToUsdc()
    run.postTokens[0] = { accountIndex: 2, amount: 1_190_092_997n, mint: USDC, owner: OTHER }
    expect(swapMismatch(SOL_TO_USDC, walletChanges(run, WALLET))).toBe('gets_less')
  })

  it('stops SOL leaving beyond the amount, the fee and the new account fee', () => {
    const run = solToUsdc()
    run.postBalances[0] = (run.postBalances[0] ?? 0n) - 1_000_000n
    expect(swapMismatch(SOL_TO_USDC, walletChanges(run, WALLET))).toBe('gives_more')
    const stock = usdcToStock()
    stock.postBalances[0] = (stock.postBalances[0] ?? 0n) - 2_000n
    expect(swapMismatch(USDC_TO_STOCK, walletChanges(stock, WALLET))).toBe('takes_other')
  })

  it('never lets a refund of the wallet’s own account pay for something else', () => {
    const run = solToUsdc()
    // The closed account's lamports went elsewhere: the wallet got nothing back.
    run.postBalances[0] = (run.postBalances[0] ?? 0n) - 2_039_280n
    expect(swapMismatch(SOL_TO_USDC, walletChanges(run, WALLET))).toBe('gives_more')
  })

  it('stops SOL parked in a new token account of the wallet as if it were the fee for opening it', () => {
    // The same swap, but the stock's new account receives 1 SOL more than opening it takes.
    const run = usdcToStock()
    run.postBalances[1] = 1_559_560n + 1_000_000_000n
    run.postBalances[0] = (run.postBalances[0] ?? 0n) - 1_000_000_000n
    const changes = walletChanges(run, WALLET)
    expect(changes.newAccountFee).toBe(1_001_559_560n)
    expect(swapMismatch(USDC_TO_STOCK, changes)).toBe('costs_more')
    // Opening one account, extensions included, stays well under the cap.
    expect(walletChanges(usdcToStock(), WALLET).largestNewAccountFee).toBe(1_559_560n)
  })

  it('stops SOL parked across many new token accounts, each under the cap for one', () => {
    /** The stock swap through middle tokens, each leaving the wallet a new, empty token account. */
    function throughMiddle(openings: bigint[]): NetworkRun {
      const run = usdcToStock()
      for (const opening of openings) {
        run.keys.push(`middle${run.keys.length}`)
        run.preBalances.push(0n)
        run.postBalances.push(opening)
        run.postTokens.push({ accountIndex: run.keys.length - 1, amount: 0n, mint: BONK, owner: WALLET })
        run.postBalances[0] = (run.postBalances[0] ?? 0n) - opening
      }
      return run
    }
    // A route through one middle token opens its account too: about 0.002 SOL more, shown as the fee.
    const middle = walletChanges(throughMiddle([2_039_280n]), WALLET)
    expect(middle.newAccountFee).toBe(1_559_560n + 2_039_280n)
    expect(swapMismatch(USDC_TO_STOCK, middle)).toBeNull()
    // Three accounts at 0.0099 SOL each pass the cap for one account, not the cap for all of them.
    const parked = walletChanges(throughMiddle([9_900_000n, 9_900_000n, 9_900_000n]), WALLET)
    expect(parked.largestNewAccountFee).toBeLessThan(NEW_ACCOUNT_FEE_CAP)
    expect(parked.newAccountFee).toBeGreaterThan(NEW_ACCOUNTS_FEE_CAP)
    expect(swapMismatch(USDC_TO_STOCK, parked)).toBe('costs_more')
  })

  it('stops a network fee no swap pays', () => {
    /** The real SOL to USDC swap with another network fee: the wallet's SOL falls by exactly the difference. */
    function withFee(fee: bigint): NetworkRun {
      const run = solToUsdc()
      run.postBalances[0] = (run.postBalances[0] ?? 0n) - (fee - run.fee)
      run.fee = fee
      return run
    }
    // Nothing else differs from the swap shown, so only the cap stops these.
    expect(swapMismatch(SOL_TO_USDC, walletChanges(withFee(1_000_000_000n), WALLET))).toBe('costs_more')
    expect(swapMismatch(SOL_TO_USDC, walletChanges(withFee(NETWORK_FEE_CAP + 1n), WALLET))).toBe('costs_more')
    expect(swapMismatch(SOL_TO_USDC, walletChanges(withFee(NETWORK_FEE_CAP), WALLET))).toBeNull()
    // The real fees, the stock order's priority fee included, stay far below it.
    expect(swapMismatch(SOL_TO_USDC, walletChanges(withFee(51_755n), WALLET))).toBeNull()
  })

  it('checks SOL received when selling for SOL', () => {
    const run: NetworkRun = {
      fee: 5_000n,
      keys: keys(2),
      postBalances: [1_000_000_000n + 50_000_000n - 5_000n, 2_039_280n],
      postTokens: [{ accountIndex: 1, amount: 0n, mint: USDC, owner: WALLET }],
      preBalances: [1_000_000_000n, 2_039_280n],
      preTokens: [{ accountIndex: 1, amount: 8_000_000n, mint: USDC, owner: WALLET }],
    }
    const shown: ShownSwap = {
      inAmount: 8_000_000n,
      inputMint: USDC,
      minOutAmount: 49_000_000n,
      outputMint: SOL,
      settlesLater: false,
    }
    expect(swapMismatch(shown, walletChanges(run, WALLET))).toBeNull()
    expect(receivedAmount(SOL, walletChanges(run, WALLET))).toBe(50_000_000n)
    expect(swapMismatch({ ...shown, minOutAmount: 51_000_000n }, walletChanges(run, WALLET))).toBe('gets_less')
  })
})

describe('receivedAmount', () => {
  it('reads what the wallet got of the bought asset', () => {
    expect(receivedAmount(USDC, walletChanges(solToUsdc(), WALLET))).toBe(606_727n)
    expect(receivedAmount(NVDAX, walletChanges(usdcToStock(), WALLET))).toBe(3_609_445n)
    expect(receivedAmount(BONK, walletChanges(solToUsdc(), WALLET))).toBeNull()
  })
})

describe('scaled amounts', () => {
  it('puts a scaled payout in the quote’s terms and allows its rounding only', () => {
    const received = scaledAmount(36_139n, 1.0011170045787927)
    expect(received).toBe(36_179n)
    expect(receivedEnough(received, 36_180n)).toBe(true)
    expect(receivedEnough(30_000n, 36_180n)).toBe(false)
    expect(scaledAmount(5n, null)).toBe(5n)
  })
})

function tokenAccount({
  closeAuthority = null,
  delegate = null,
  delegatedAmount = 0n,
  owner = WALLET,
}: {
  closeAuthority?: string | null
  delegate?: string | null
  delegatedAmount?: bigint
  owner?: string
}): Uint8Array {
  const data = new Uint8Array(165)
  const key = getAddressEncoder()
  data.set(key.encode(USDC as never), 0)
  data.set(key.encode(owner as never), 32)
  data.set(getU64Encoder().encode(5n), 64)
  if (delegate) {
    data.set(getU32Encoder().encode(1), 72)
    data.set(key.encode(delegate as never), 76)
  }
  data[108] = 1
  data.set(getU64Encoder().encode(delegatedAmount), 121)
  if (closeAuthority) {
    data.set(getU32Encoder().encode(1), 129)
    data.set(key.encode(closeAuthority as never), 133)
  }
  return data
}

describe('token account rights', () => {
  it('reads the owner, the delegate and the close authority', () => {
    expect(readTokenRights(tokenAccount({ closeAuthority: OTHER, delegate: OTHER, delegatedAmount: 7n }))).toEqual({
      closeAuthority: OTHER,
      delegate: OTHER,
      delegatedAmount: 7n,
      owner: WALLET,
    })
    expect(readTokenRights(new Uint8Array(100))).toBeNull()
  })

  it('flags a new delegate, a new close authority and a new owner', () => {
    const plain = readTokenRights(tokenAccount({}))
    expect(rightsGiven(WALLET, plain, plain)).toBe(false)
    expect(rightsGiven(WALLET, plain, readTokenRights(tokenAccount({ delegate: OTHER, delegatedAmount: 1n })))).toBe(
      true,
    )
    expect(rightsGiven(WALLET, plain, readTokenRights(tokenAccount({ closeAuthority: OTHER })))).toBe(true)
    expect(rightsGiven(WALLET, plain, readTokenRights(tokenAccount({ owner: OTHER })))).toBe(true)
    expect(rightsGiven(WALLET, null, readTokenRights(tokenAccount({ delegate: OTHER })))).toBe(true)
  })

  it('leaves alone a delegate the wallet had before, while it gains nothing', () => {
    const before = readTokenRights(tokenAccount({ delegate: OTHER, delegatedAmount: 9n }))
    expect(rightsGiven(WALLET, before, readTokenRights(tokenAccount({ delegate: OTHER, delegatedAmount: 4n })))).toBe(
      false,
    )
    expect(rightsGiven(WALLET, before, readTokenRights(tokenAccount({ delegate: OTHER, delegatedAmount: 10n })))).toBe(
      true,
    )
  })
})
