import { describe, expect, it } from '@jest/globals'

import { SYSTEM_PROGRAM } from '@/features/swap/util/swap-check'

import { type CompiledSwapMessage, ownSwapCheck } from './swap-own-check'

// The phone's own check of a swap transaction, from its bytes alone.

const WALLET = 'J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh'
const STRANGER = '7xKXtg2CW87d97TXJSDpbD5jBkheTqA83TZRuJosgAsU'
const OWN_ACCOUNT = 'E9My4FVtePJicss7kbN3FchPrjaEJ6up51AG3Bzb7NZU'
const DFLOW = 'DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH'
const BUDGET = 'ComputeBudget111111111111111111111111111111'
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'

const KEYS = [WALLET, OWN_ACCOUNT, STRANGER, BUDGET, DFLOW, SYSTEM_PROGRAM, TOKEN, TOKEN_2022]
const at = (key: string) => KEYS.indexOf(key)

/** The shape of a real order Lunko Edge answered for SOL → USDC (15.12): two budget calls and DFlow, nothing else. */
const REAL_SHAPE: CompiledSwapMessage['instructions'] = [
  { data: [2, 0, 0, 0, 0], programAddressIndex: at(BUDGET) },
  { data: [3, 0, 0, 0, 0, 0, 0, 0, 0], programAddressIndex: at(BUDGET) },
  { accountIndices: [at(WALLET), at(OWN_ACCOUNT), 9, 10], data: [47], programAddressIndex: at(DFLOW) },
  { accountIndices: [11, 12, at(WALLET), at(DFLOW)], data: [248], programAddressIndex: at(DFLOW) },
]

function message(extra: CompiledSwapMessage['instructions'] = [], signers = 1, keys = KEYS): CompiledSwapMessage {
  return { header: { numSignerAccounts: signers }, instructions: [...REAL_SHAPE, ...extra], staticAccounts: keys }
}

describe("the phone's own check of a swap", () => {
  it('passes the shape a real order has', () => {
    expect(ownSwapCheck(message(), WALLET, false)).toBeNull()
  })

  it('wants the wallet to pay and to sign alone, unless a market maker signs a stock order too', () => {
    expect(ownSwapCheck(message(), STRANGER, false)).toBe('not_signer')
    expect(ownSwapCheck(message([], 2, [STRANGER, WALLET, ...KEYS.slice(1)]), WALLET, false)).toBe('other_signer')
    expect(ownSwapCheck(message([], 2, [STRANGER, WALLET, ...KEYS.slice(1)]), WALLET, true)).toBeNull()
  })

  it('stops SOL leaving the wallet, or the wallet being given away, at the top level', () => {
    const transfer = {
      accountIndices: [at(WALLET), at(STRANGER)],
      data: [2, 0, 0, 0],
      programAddressIndex: at(SYSTEM_PROGRAM),
    }
    const assign = { accountIndices: [at(WALLET)], data: [1, 0, 0, 0], programAddressIndex: at(SYSTEM_PROGRAM) }
    expect(ownSwapCheck(message([transfer]), WALLET, false)).toBe('moves_sol')
    expect(ownSwapCheck(message([assign]), WALLET, false)).toBe('moves_sol')
  })

  it('stops the wallet handing its tokens or their rights to someone, in both token programs', () => {
    for (const program of [TOKEN, TOKEN_2022]) {
      const index = at(program)
      const transfer = {
        accountIndices: [at(OWN_ACCOUNT), at(STRANGER), at(WALLET)],
        data: [3],
        programAddressIndex: index,
      }
      const checked = {
        accountIndices: [at(OWN_ACCOUNT), 9, at(STRANGER), at(WALLET)],
        data: [12],
        programAddressIndex: index,
      }
      const approve = {
        accountIndices: [at(OWN_ACCOUNT), at(STRANGER), at(WALLET)],
        data: [4],
        programAddressIndex: index,
      }
      const authority = { accountIndices: [at(OWN_ACCOUNT), at(WALLET)], data: [6], programAddressIndex: index }
      for (const instruction of [transfer, checked, approve, authority]) {
        expect(ownSwapCheck(message([instruction]), WALLET, false)).toBe('moves_tokens')
      }
    }
  })

  it('lets the wallet close its own token account to itself, never to someone else', () => {
    const toSelf = {
      accountIndices: [at(OWN_ACCOUNT), at(WALLET), at(WALLET)],
      data: [9],
      programAddressIndex: at(TOKEN),
    }
    const away = {
      accountIndices: [at(OWN_ACCOUNT), at(STRANGER), at(WALLET)],
      data: [9],
      programAddressIndex: at(TOKEN),
    }
    const sync = { accountIndices: [at(OWN_ACCOUNT)], data: [17], programAddressIndex: at(TOKEN) }
    expect(ownSwapCheck(message([sync, toSelf]), WALLET, false)).toBeNull()
    expect(ownSwapCheck(message([away]), WALLET, false)).toBe('closes_elsewhere')
  })
})
