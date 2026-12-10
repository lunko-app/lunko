import { describe, expect, it } from '@jest/globals'
import {
  address,
  appendTransactionMessageInstructions,
  createTransactionMessage,
  getTransactionMessageComputeUnitLimit,
  getTransactionMessageComputeUnitPrice,
  getTransactionMessagePriorityFeeLamports,
  pipe,
  setTransactionMessageFeePayer,
} from '@solana/kit'

import { COMPUTE_UNIT_PRICE, COMPUTE_UNITS, fromWallet, networkFee, priorityFee, withBudget } from './vault-fees'
import { systemTransfer } from './vault-instructions'

const wallet = address('HZ8F5bV3obS1KrNu6XasxYt3vJeXJdGqNYFrUSzVBNM8')
const vault = address('9nPgAhvVS2cq8SkNQhzNgbGTwzQovJtHK4mdkLtaaK32')
const topUp = [systemTransfer(wallet, vault, 1n)]
const v0Message = () =>
  pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayer(wallet, m),
    (m) => appendTransactionMessageInstructions(topUp, m),
  )
const v1Message = () =>
  pipe(
    createTransactionMessage({ version: 1 }),
    (m) => setTransactionMessageFeePayer(wallet, m),
    (m) => appendTransactionMessageInstructions(topUp, m),
  )

describe('the vault’s fees, set by the module itself', () => {
  it('prices every step from its own limit, as the network does', () => {
    expect(priorityFee(1)).toBe(1n) // a part of a lamport rounds up
    expect(networkFee(COMPUTE_UNITS.create)).toBe(135_000n)
    expect(networkFee(COMPUTE_UNITS.request)).toBe(14_000n)
    expect(networkFee(COMPUTE_UNITS.wallet)).toBe(9_000n)
    expect(networkFee(COMPUTE_UNITS.key)).toBe(38_000n)
    expect(networkFee(COMPUTE_UNITS.payout)).toBe(10_000n)
    expect(networkFee(COMPUTE_UNITS.deposit)).toBe(5_100n)
  })

  it('leaves room over what each step used on devnet', () => {
    const used = { create: 1_115_556, deposit: 450, key: 280_999, payout: 38_874, request: 64_778, wallet: 17_792 }
    for (const step of Object.keys(used) as (keyof typeof used)[]) {
      expect(COMPUTE_UNITS[step]).toBeGreaterThanOrEqual(Math.ceil(used[step] * 1.15))
    }
    // No transaction may ask for more than 1.4 million.
    expect(Math.max(...Object.values(COMPUTE_UNITS))).toBeLessThanOrEqual(1_400_000)
  })

  it('writes the limit and the price into a v0 transaction', () => {
    const m = withBudget(v0Message(), false, COMPUTE_UNITS.payout)
    expect(getTransactionMessageComputeUnitLimit(m)).toBe(COMPUTE_UNITS.payout)
    expect(getTransactionMessageComputeUnitPrice(m)).toBe(COMPUTE_UNIT_PRICE)
  })

  it('writes the limit and the whole priority fee into a v1 transaction', () => {
    const m = withBudget(v1Message(), true, COMPUTE_UNITS.key)
    expect(getTransactionMessageComputeUnitLimit(m)).toBe(COMPUTE_UNITS.key)
    expect(getTransactionMessagePriorityFeeLamports(m)).toBe(priorityFee(COMPUTE_UNITS.key))
  })

  it('takes only the fee from the wallet when the step brings money in, as a payout does', () => {
    const fee = networkFee(COMPUTE_UNITS.payout)
    // The Seeker run of 10.12: the payout's review read "0,-1999 SOL" from the wallet.
    expect(fromWallet(fee - 20_000_000n, fee)).toBe(fee)
    expect(fromWallet(20_000_000n + networkFee(COMPUTE_UNITS.deposit), networkFee(COMPUTE_UNITS.deposit))).toBe(
      20_005_100n,
    )
    expect(fromWallet(null, fee)).toBeNull()
  })
})
