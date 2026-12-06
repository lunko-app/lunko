import { describe, expect, it, jest } from '@jest/globals'

import { kindOfAccount } from './classify-addresses'

// babel-jest hoists this mock above the imports.
jest.mock('@/core/config', () => ({ EDGE_RPC_URL: { mainnet: 'https://edge.invalid/rpc/mainnet' } }))

const MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
const TOKEN = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const TOKEN_2022 = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'

describe('what an address is on the chain', () => {
  it('opens a token by its mint, in either token program', () => {
    expect(kindOfAccount(MINT, { data: { parsed: { type: 'mint' } }, owner: TOKEN })).toEqual({
      kind: 'token',
      mint: MINT,
    })
    expect(kindOfAccount(MINT, { data: { parsed: { type: 'mint' } }, owner: TOKEN_2022 })).toEqual({
      kind: 'token',
      mint: MINT,
    })
  })

  it("opens a token account's token", () => {
    const account = { data: { parsed: { info: { mint: MINT }, type: 'account' } }, owner: TOKEN }
    expect(kindOfAccount('SomeTokenAccount1111111111111111111111111111', account)).toEqual({
      kind: 'token',
      mint: MINT,
    })
  })

  it('tells a wallet or a program from a token, and an empty address from both', () => {
    expect(kindOfAccount(MINT, { data: ['', 'base64'], owner: '11111111111111111111111111111111' })).toEqual({
      kind: 'wallet',
    })
    expect(kindOfAccount(MINT, null)).toEqual({ kind: 'empty' })
  })
})
