import { describe, expect, it, jest } from '@jest/globals'
import { type RpcTransport, SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, SolanaError } from '@solana/kit'

import { EdgeUnreachableError } from '@/features/account/data-access/edge-account'

import { edgeRpcTransport, kindOfAccount } from './classify-addresses'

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

describe('reaching the chain through Edge', () => {
  const failing = (error: unknown): RpcTransport => (() => Promise.reject(error)) as RpcTransport
  const call = (transport: RpcTransport, signal?: AbortSignal) => transport({ payload: {}, signal })

  it('calls a request that got no answer the phone being offline, whatever fetch threw', async () => {
    // Expo's fetch throws its own error class on a dead network, not the platform's TypeError.
    class FetchError extends Error {}
    await expect(call(edgeRpcTransport(failing(new FetchError('fetch failed: offline'))))).rejects.toBeInstanceOf(
      EdgeUnreachableError,
    )
    await expect(call(edgeRpcTransport(failing(new TypeError('Network request failed'))))).rejects.toBeInstanceOf(
      EdgeUnreachableError,
    )
  })

  it("keeps the service's answer and a cancelled request as they are", async () => {
    const answered = new SolanaError(SOLANA_ERROR__RPC__TRANSPORT_HTTP_ERROR, {
      headers: new Headers(),
      message: 'Service Unavailable',
      statusCode: 503,
    })
    await expect(call(edgeRpcTransport(failing(answered)))).rejects.toBe(answered)
    const garbled = new SyntaxError('Unexpected token <')
    await expect(call(edgeRpcTransport(failing(garbled)))).rejects.toBe(garbled)
    const controller = new AbortController()
    controller.abort()
    const aborted = new Error('aborted')
    await expect(call(edgeRpcTransport(failing(aborted)), controller.signal)).rejects.toBe(aborted)
  })

  it('passes an answer through', async () => {
    const answer = { jsonrpc: '2.0', result: { value: [] } }
    const ok = (() => Promise.resolve(answer)) as RpcTransport
    await expect(call(edgeRpcTransport(ok))).resolves.toBe(answer)
  })
})
