import { describe, expect, it } from '@jest/globals'

import type { ChainState, PayoutRequest } from './vault-chain'
import { roundOf, solString, stepOf } from './vault-steps'

const chain = (vault: ChainState['vault']): ChainState => ({
  clockOffset: 0,
  keyAccountExists: true,
  keyNonce: new Uint8Array(32),
  vault,
  walletLamports: 1_000_000_000n,
})
const vault = (lamports: bigint, request: PayoutRequest | null) => ({
  lamports,
  request,
  timeLock: 30,
  transactionIndex: request?.index ?? 0n,
})
const request = (
  status: PayoutRequest['status'],
  wallet: boolean,
  key: boolean,
  approvedAt: bigint | null = null,
): PayoutRequest => ({
  approvedAt,
  approvedByKey: key,
  approvedByWallet: wallet,
  index: 1n,
  status,
})
const placed = { settings: 'settings' }

describe('practice vault steps, read from the chain', () => {
  it('starts with creating the vault', () => {
    expect(stepOf(null, null, 0)).toBe('create')
    expect(stepOf({}, chain(null), 0)).toBe('create')
  })

  it('asks for a payout when the vault holds practice money, and for money when it is empty', () => {
    expect(stepOf(placed, chain(vault(20_000_000n, null)), 0)).toBe('request')
    expect(stepOf(placed, chain(vault(0n, request('Executed', true, true, 100n))), 0)).toBe('deposit')
  })

  it('waits for the second confirmation, the post-quantum one, after the wallet’s', () => {
    expect(stepOf(placed, chain(vault(20_000_000n, request('Active', true, false))), 0)).toBe('key')
    expect(stepOf(placed, chain(vault(20_000_000n, request('Active', false, false))), 0)).toBe('wallet')
  })

  it('opens the payout only after the time lock', () => {
    const approved = chain(vault(20_000_000n, request('Approved', true, true, 1_000n)))
    expect(stepOf(placed, approved, 1_029)).toBe('wait')
    expect(stepOf(placed, approved, 1_030)).toBe('payout')
  })

  it('ends a round with the payout, and starts the list again when money is put back', () => {
    const paid = request('Executed', true, true, 100n)
    // Paid out, the vault empty: the whole round reads as done, with the paid-out line.
    const emptied = stepOf(placed, chain(vault(0n, paid)), 0)
    expect(roundOf(emptied, paid.status)).toEqual({
      marks: { create: 'done', key: 'done', payout: 'done', request: 'done', wait: 'done', wallet: 'done' },
      paidOut: true,
    })
    // Money put back (the Seeker run of 10.12 showed the last payout as done here): a new round.
    const toppedUp = stepOf(placed, chain(vault(20_000_000n, paid)), 0)
    expect(toppedUp).toBe('request')
    expect(roundOf(toppedUp, paid.status)).toEqual({
      marks: { create: 'done', key: 'later', payout: 'later', request: 'later', wait: 'later', wallet: 'later' },
      paidOut: false,
    })
    // Exactly as the first round read at the same step, when no payout had been asked for yet.
    expect(roundOf(toppedUp, paid.status)).toEqual(roundOf(stepOf(placed, chain(vault(20_000_000n, null)), 0), null))
  })

  it('marks the steps before the current one done and the current one now', () => {
    expect(roundOf('create', null).marks).toEqual({
      create: 'now',
      key: 'later',
      payout: 'later',
      request: 'later',
      wait: 'later',
      wallet: 'later',
    })
    expect(roundOf('wait', 'Approved').marks).toEqual({
      create: 'done',
      key: 'done',
      payout: 'later',
      request: 'done',
      wait: 'now',
      wallet: 'done',
    })
    // No wallet yet: nothing is current.
    expect(Object.values(roundOf('connect', null).marks)).toEqual(Array(6).fill('later'))
  })

  it('writes lamports as exact SOL', () => {
    expect(solString(20_000_000n)).toBe('0.02')
    expect(solString(5_000n)).toBe('0.000005')
    expect(solString(1_500_000_000n)).toBe('1.5')
    expect(solString(0n)).toBe('0')
    expect(solString(-19_990_000n)).toBe('-0.01999')
  })
})
