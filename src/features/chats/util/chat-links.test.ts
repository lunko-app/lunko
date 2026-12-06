import { describe, expect, it } from '@jest/globals'
import { paidLink, parseChatLink, solToLamports } from './chat-links'

const MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
const WALLET = 'J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh'
const SIGNATURE = '3uWGwEwgrtVdP7Nfk19w4SPwY1tWk3Mq4gsN7E7A21FFKApPqdbVfs5vjyRDUADQM47VypG8MKHVfh2ZwQMNVK7n'

describe('chat links', () => {
  it('reads an asset by its contract address only', () => {
    expect(parseChatLink(`lunko://asset/solana/${MINT}`)).toEqual({ kind: 'asset', mint: MINT, network: 'solana' })
    expect(parseChatLink('lunko://asset/solana/BONK')).toBeNull()
    expect(parseChatLink(`lunko://asset/ethereum/${MINT}`)).toBeNull()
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
