import { describe, expect, it } from '@jest/globals'

import { SWAP_COPY } from '@/features/swap/swap-copy'

import { swapFacts } from './swap-facts'

const copy = SWAP_COPY.en

describe('the facts under the swap cards', () => {
  it('leaves out what the cards already say: the amount given and the amount got', () => {
    const rows = swapFacts({ atLeast: '72.81 JUP', copy, fee: '0.000005 SOL', newAccountFee: null, route: 'Meteora' })
    expect(rows.map((row) => row.label)).toEqual(['At least', 'Network fee', 'Network'])
    expect(rows.map((row) => row.value)).toEqual(['72.81 JUP', '0.000005 SOL', 'Solana'])
    expect(rows.map((row) => row.label)).not.toEqual(expect.arrayContaining(['You pay', 'You get ≈']))
  })

  it('adds the fee for a new token account with the same figure under its info, and the route under the network', () => {
    const rows = swapFacts({
      atLeast: '72.81 JUP',
      copy,
      fee: '0.000005 SOL',
      newAccountFee: '0.00203928 SOL',
      route: 'Meteora',
    })
    expect(rows.map((row) => row.label)).toEqual(['At least', 'Network fee', copy.factNewAccount, 'Network'])
    expect(rows[2]).toEqual({
      info: { body: copy.newAccountInfo('0.00203928 SOL'), title: copy.factNewAccount },
      label: copy.factNewAccount,
      value: '0.00203928 SOL',
    })
    expect(rows[3].info).toEqual({ body: `${copy.factRoute}: Meteora`, title: copy.factNetwork })
  })
})
