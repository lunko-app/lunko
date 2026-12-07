import { describe, expect, it } from '@jest/globals'

import { formatSol, formatSolExact, solAmount } from './format-sol'

describe('SOL balance', () => {
  it('keeps at most four decimals and never rounds up', () => {
    expect(formatSol(521_398_712n)).toBe('0.5213 SOL')
    expect(formatSol(999_999_999n, 'uk')).toBe('0,9999 SOL')
    expect(formatSol(2_000_000_000n)).toBe('2 SOL')
  })

  it('groups whole SOL', () => {
    expect(formatSol(12_345_500_000_000n)).toBe('12,345.5 SOL')
    expect(formatSol(12_345_500_000_000n, 'uk')).toBe('12 345,5 SOL')
  })

  it('does not show a dust balance as zero', () => {
    expect(formatSol(5_000n, 'uk')).toBe('< 0,0001 SOL')
    expect(formatSol(0n)).toBe('0 SOL')
  })

  it('gives the exact decimal amount for an estimate', () => {
    expect(solAmount(521_398_712n)).toBe('0.521398712')
    expect(solAmount(3_000_000_000n)).toBe('3')
  })
})

describe('SOL cost', () => {
  it('shows a fee to the last lamport', () => {
    expect(formatSolExact(5_261n)).toBe('0.000005261 SOL')
    expect(formatSolExact(1_559_560n, 'uk')).toBe('0,00155956 SOL')
    expect(formatSolExact(2_000_000_000n)).toBe('2 SOL')
  })
})
