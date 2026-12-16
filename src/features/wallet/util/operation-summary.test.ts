import { describe, expect, it } from '@jest/globals'

import {
  activityAssetText,
  formatAssetAmount,
  formatAssetChange,
  type RawTransaction,
  summarizeOperation,
} from './operation-summary'

const ME = 'MeMeMeMeMeMeMeMeMeMeMeMeMeMeMeMeMeMeMeMeMe11'
const MIA = 'MiaMiaMiaMiaMiaMiaMiaMiaMiaMiaMiaMiaMiaMia11'
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const WSOL = 'So11111111111111111111111111111111111111112'

function tx(parts: {
  keys?: string[]
  pre?: number[]
  post?: number[]
  fee?: number
  preTokens?: { index: number; mint: string; owner: string; amount: string; decimals: number }[]
  postTokens?: { index: number; mint: string; owner: string; amount: string; decimals: number }[]
  err?: unknown
}): RawTransaction {
  const tokens = (list: typeof parts.preTokens) =>
    (list ?? []).map((item) => ({
      accountIndex: item.index,
      mint: item.mint,
      owner: item.owner,
      uiTokenAmount: { amount: item.amount, decimals: item.decimals },
    }))
  return {
    meta: {
      err: parts.err ?? null,
      fee: parts.fee ?? 5000,
      postBalances: parts.post ?? [],
      postTokenBalances: tokens(parts.postTokens),
      preBalances: parts.pre ?? [],
      preTokenBalances: tokens(parts.preTokens),
    },
    transaction: { message: { accountKeys: (parts.keys ?? [ME, MIA]).map((pubkey) => ({ pubkey })) } },
  }
}

describe('summarizeOperation', () => {
  it('reads a SOL payment without the network fee', () => {
    const summary = summarizeOperation(tx({ post: [8_995_000, 1_001_000_000], pre: [10_000_000, 1_000_000_000] }), ME)
    expect(summary.kind).toBe('sent')
    expect(summary.out).toEqual({ change: -1_000_000n, decimals: 9, mint: null })
  })

  it('reads SOL that came in from someone else', () => {
    const summary = summarizeOperation(tx({ keys: [MIA, ME], post: [0, 2_500_000_000], pre: [0, 2_000_000_000] }), ME)
    expect(summary).toEqual({ in: { change: 500_000_000n, decimals: 9, mint: null }, kind: 'received', out: null })
  })

  it('reads a USDC payment and leaves the rent of a new account out', () => {
    const summary = summarizeOperation(
      tx({
        keys: [ME, MIA, 'MyUsdcAccount', 'MiaUsdcAccount'],
        post: [7_955_000, 0, 2_039_280, 2_039_280],
        postTokens: [
          { amount: '900000', decimals: 6, index: 2, mint: USDC, owner: ME },
          { amount: '100000', decimals: 6, index: 3, mint: USDC, owner: MIA },
        ],
        pre: [10_000_000, 0, 2_039_280, 0],
        preTokens: [{ amount: '1000000', decimals: 6, index: 2, mint: USDC, owner: ME }],
      }),
      ME,
    )
    expect(summary.kind).toBe('sent')
    expect(summary.out).toEqual({ change: -100_000n, decimals: 6, mint: USDC })
  })

  it('reads a swap of SOL for USDC, wrapped SOL counted as SOL', () => {
    const summary = summarizeOperation(
      tx({
        keys: [ME, 'MyWsol', 'MyUsdcAccount'],
        post: [9_000_000_000, 0, 2_039_280],
        postTokens: [
          { amount: '0', decimals: 9, index: 1, mint: WSOL, owner: ME },
          { amount: '150000000', decimals: 6, index: 2, mint: USDC, owner: ME },
        ],
        pre: [9_000_005_000, 0, 2_039_280],
        preTokens: [
          { amount: '1000000000', decimals: 9, index: 1, mint: WSOL, owner: ME },
          { amount: '0', decimals: 6, index: 2, mint: USDC, owner: ME },
        ],
      }),
      ME,
    )
    expect(summary.kind).toBe('swap')
    expect(summary.out).toEqual({ change: -1_000_000_000n, decimals: 9, mint: null })
    expect(summary.in).toEqual({ change: 150_000_000n, decimals: 6, mint: USDC })
  })

  it('keeps an operation that moved nothing, or failed, without an amount', () => {
    expect(summarizeOperation(tx({ post: [9_995_000, 0], pre: [10_000_000, 0] }), ME).kind).toBe('other')
    expect(summarizeOperation(tx({ err: { InstructionError: [0, 'Custom'] } }), ME).kind).toBe('other')
    expect(summarizeOperation(null, ME).kind).toBe('other')
  })
})

describe('formatAssetChange', () => {
  it('writes the amount the way the reader reads numbers, cut and never rounded up', () => {
    expect(formatAssetChange({ change: -1_000_000n, decimals: 9, mint: null }, 'devnet', 'uk')).toBe('0,001 SOL')
    expect(formatAssetChange({ change: 1_234_567_891n, decimals: 6, mint: USDC }, 'mainnet-beta', 'en')).toBe(
      '1,234.567891 USDC',
    )
    expect(formatAssetChange({ change: 5n, decimals: 9, mint: null }, 'devnet', 'en')).toBe('< 0.000001 SOL')
  })

  it('takes the marks of every other interface language from its catalog', () => {
    const amount = { change: 1_234_567_891n, decimals: 6, mint: USDC }
    expect(formatAssetChange(amount, 'mainnet-beta', 'de')).toBe('1.234,567891 USDC')
    expect(formatAssetAmount({ change: 5n, decimals: 9, mint: null }, 'tr')).toBe('< 0,000001')
  })

  it('never names a token LUNKO does not know by its ticker', () => {
    const unknown = { change: 2_500_000n, decimals: 6, mint: 'Unknown111' }
    expect(formatAssetChange(unknown, 'mainnet-beta', 'uk')).toBeNull()
    expect(formatAssetAmount(unknown, 'uk')).toBe('2,5')
  })
})

describe('activityAssetText', () => {
  const NVDAX = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
  const bought = { change: 5_000_000n, decimals: 8, mint: NVDAX }

  it('keeps a payment currency as LUNKO names it', () => {
    const paid = { change: -5_000_000n, decimals: 6, mint: USDC }
    const known = formatAssetChange(paid, 'mainnet-beta', 'uk')
    expect(activityAssetText(paid, known, null, 'uk', 'інший токен')).toBe('5 USDC')
  })

  it('names a bought stock the way "My money" does, and shows the amount alone while Edge is asked', () => {
    expect(activityAssetText(bought, null, 'NVDAx', 'uk', 'інший токен')).toBe('0,05 NVDAx')
    expect(activityAssetText(bought, null, undefined, 'en', 'another token')).toBe('0.05')
  })

  it('says "another token" when the token is not to be named', () => {
    expect(activityAssetText(bought, null, null, 'en', 'another token')).toBe('0.05 (another token)')
  })
})
