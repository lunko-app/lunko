import { describe, expect, it } from '@jest/globals'
import type { Address } from '@solana/kit'

import { payRequestLink, type PayRequest } from '@/features/pay/util/pay-request'

import { assetLink, paidLink, parseChatLink, solToLamports, walletAskLink, walletLink } from './chat-links'

const MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
const WALLET = 'J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh'
const SIGNATURE = '3uWGwEwgrtVdP7Nfk19w4SPwY1tWk3Mq4gsN7E7A21FFKApPqdbVfs5vjyRDUADQM47VypG8MKHVfh2ZwQMNVK7n'

describe('chat links', () => {
  it('reads an asset by its contract address only', () => {
    expect(parseChatLink(`lunko://asset/solana/${MINT}`)).toEqual({ kind: 'asset', mint: MINT, network: 'solana' })
    expect(parseChatLink('lunko://asset/solana/BONK')).toBeNull()
    expect(parseChatLink(`lunko://asset/ethereum/${MINT}`)).toBeNull()
  })

  it('sends a card from the Lens as the address alone, the same link Mia sends', () => {
    expect(assetLink(MINT)).toBe(`lunko://asset/solana/${MINT}`)
    expect(parseChatLink(assetLink(MINT))).toEqual({ kind: 'asset', mint: MINT, network: 'solana' })
  })

  it('reads a practice payment request with an exact amount', () => {
    expect(parseChatLink(`lunko://request/solana-devnet/${WALLET}?amount=0.001&token=SOL`)).toEqual({
      amountSol: '0.001',
      cluster: 'devnet',
      kind: 'request',
      lamports: 1_000_000n,
      recipient: WALLET,
    })
    expect(parseChatLink(`lunko://request/solana-devnet/${WALLET}?amount=-1`)).toBeNull()
    expect(parseChatLink(`lunko://request/solana-devnet/${WALLET}?amount=0.001&token=USDC`)).toBeNull()
    // Real money is never requested through this link.
    expect(parseChatLink(`lunko://request/solana-mainnet/${WALLET}?amount=0.001`)).toBeNull()
  })

  it('round-trips a payment notice', () => {
    expect(parseChatLink(paidLink(SIGNATURE))).toEqual({ cluster: 'devnet', kind: 'paid', signature: SIGNATURE })
  })

  it('reads a Verified Request with its signature, on either network', () => {
    const request: PayRequest = {
      amount: '5',
      cluster: 'mainnet-beta',
      currency: 'USDC',
      handle: 'mia_demo',
      mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' as Address,
      proof: SIGNATURE,
      recipient: WALLET as Address,
      reference: MINT as Address,
      requestId: '0f8fad5b-d9cb-469f-a165-70867728950e',
    }
    expect(parseChatLink(payRequestLink(request))).toEqual({ kind: 'verified-request', request })
    const practice = { ...request, cluster: 'devnet' as const, currency: 'SOL' as const, mint: null }
    expect(parseChatLink(payRequestLink(practice))).toEqual({ kind: 'verified-request', request: practice })
    // A signed request that fails any field check is not shown as a request at all.
    expect(parseChatLink(payRequestLink(request).replace('amount=5', 'amount=five'))).toBeNull()
  })

  it('reads a payment notice for a request on the real network', () => {
    const id = '0f8fad5b-d9cb-469f-a165-70867728950e'
    expect(parseChatLink(paidLink(SIGNATURE, 'mainnet-beta', id))).toEqual({
      cluster: 'mainnet-beta',
      kind: 'paid',
      requestId: id,
      signature: SIGNATURE,
    })
    expect(parseChatLink(`lunko://paid/solana/${SIGNATURE}?id=nope`)).toBeNull()
    expect(parseChatLink(`lunko://paid/solana/${SIGNATURE}?memo=hi`)).toBeNull()
  })

  it('round-trips the ask for a wallet address and the shared address', () => {
    expect(parseChatLink(walletAskLink())).toEqual({ kind: 'wallet-ask' })
    expect(parseChatLink(walletLink(WALLET))).toEqual({ address: WALLET, kind: 'wallet' })
  })

  it('refuses a shared address that is not a Solana address', () => {
    expect(parseChatLink('lunko://wallet/solana/BONK')).toBeNull()
    expect(parseChatLink(`lunko://wallet/ethereum/${WALLET}`)).toBeNull()
    expect(parseChatLink(`lunko://wallet/solana/${WALLET}?amount=5`)).toBeNull()
    expect(parseChatLink('lunko://ask/wallet?x=1')).toBeNull()
  })

  it('leaves ordinary texts alone', () => {
    expect(parseChatLink('こんにちは')).toBeNull()
    expect(parseChatLink(`see lunko://asset/solana/${MINT}`)).toBeNull()
  })

  it('converts SOL to lamports without floating point', () => {
    expect(solToLamports('0.001')).toBe(1_000_000n)
    expect(solToLamports('1.5')).toBe(1_500_000_000n)
    expect(solToLamports('0.0000000001')).toBeNull()
    expect(solToLamports('0')).toBeNull()
    expect(solToLamports('1e3')).toBeNull()
  })
})
