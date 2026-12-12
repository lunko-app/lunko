import { describe, expect, it } from '@jest/globals'

import {
  effectiveStockMultiplier,
  formatStockMultiplier,
  parseStockMintAccountInfo,
  stockMultiplierDeltaPercent,
} from './stock-multiplier'

describe('T-206 Stock as Money — Token-2022 multiplier & transfer rules', () => {
  it('reads current and scheduled scaledUiAmountConfig multipliers on Solana Token-2022 mints', () => {
    const rpcPayload = {
      value: {
        data: {
          parsed: {
            info: {
              decimals: 8,
              extensions: [
                {
                  extension: 'scaledUiAmountConfig',
                  state: {
                    authority: 'S7vYFFWH6BjJyEsdrPQpqpYTqLTrPRK6KW3VwsJuRaS',
                    multiplier: '1.005',
                    newMultiplier: '1.045',
                    newMultiplierEffectiveTimestamp: 1_800_000_000,
                  },
                },
                {
                  extension: 'pausableConfig',
                  state: { authority: 'JDq14BWvqCRFNu1krb12bcRpbGtJZ1FLEakMw6FdxJNs', paused: false },
                },
                {
                  extension: 'transferHook',
                  state: {
                    authority: '5aMNNLQJwAEeoemTEMkv5NVjqKwvvefRYCQ5Z67HFvEq',
                    // Disabled OptionalNonZeroPubkey in SPL Token-2022 jsonParsed
                    programId: '11111111111111111111111111111111',
                  },
                },
              ],
            },
            type: 'mint',
          },
          program: 'spl-token-2022',
        },
      },
    }

    // Before effective timestamp: uses `multiplier` (1.005)
    const before = parseStockMintAccountInfo(rpcPayload, 1_799_999_999)
    expect(before).not.toBeNull()
    expect(before?.decimals).toBe(8)
    expect(before?.effectiveMultiplier).toBeCloseTo(1.005, 6)
    expect(before?.transferRule).toBe('ready')
    expect(before?.issuerReason).toBeNull()

    // At or after effective timestamp: switches to `newMultiplier` (1.045)
    const after = parseStockMintAccountInfo(rpcPayload, 1_800_000_000)
    expect(after?.effectiveMultiplier).toBeCloseTo(1.045, 6)

    // Simulated multiplier update since purchase/save baseline (1.005 -> 1.045 = +3.9801%)
    const delta = stockMultiplierDeltaPercent(before?.effectiveMultiplier, after?.effectiveMultiplier)
    expect(delta).not.toBeNull()
    expect(delta ?? 0).toBeCloseTo(3.9801, 3)
  })

  it('flags paused or hook-restricted Token-2022 mints before opening chat send', () => {
    const pausedMint = parseStockMintAccountInfo({
      value: {
        data: {
          parsed: {
            info: {
              decimals: 8,
              extensions: [{ extension: 'pausableConfig', state: { paused: true } }],
            },
          },
        },
      },
    })
    expect(pausedMint?.paused).toBe(true)
    expect(pausedMint?.transferRule).toBe('paused')

    const hookMint = parseStockMintAccountInfo({
      value: {
        data: {
          parsed: {
            info: {
              decimals: 8,
              extensions: [
                {
                  extension: 'transferHook',
                  state: { programId: 'Hook111111111111111111111111111111111111111' },
                },
              ],
            },
          },
        },
      },
    })
    expect(hookMint?.activeTransferHookProgram).toBe('Hook111111111111111111111111111111111111111')
    expect(hookMint?.transferRule).toBe('restricted')
  })

  it('formats multipliers and handles missing baselines safely', () => {
    expect(effectiveStockMultiplier(null)).toBe(1)
    expect(stockMultiplierDeltaPercent(null, 1.05)).toBeNull()
    expect(stockMultiplierDeltaPercent(1, 2)).toBeCloseTo(100, 5)
    expect(formatStockMultiplier(1.0245, ',')).toBe('1,0245')
    expect(formatStockMultiplier(1, '.')).toBe('1.0000')
  })
})
