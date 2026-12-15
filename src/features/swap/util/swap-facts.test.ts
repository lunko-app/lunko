import { describe, expect, it } from '@jest/globals'

import { formatFinePercent } from '@/features/market/util/format'
import { SWAP_COPY } from '@/features/swap/swap-copy'

import { swapFacts } from './swap-facts'

const copy = SWAP_COPY.en
const base = { atLeast: '72.81 JUP', copy, fee: '0.000005 SOL', newAccountFee: null, route: 'Meteora' }

describe('the facts under the swap cards', () => {
  it('leaves out what the cards already say: the amount given and the amount got', () => {
    const rows = swapFacts({ ...base, impact: null, slippage: null })
    expect(rows.map((row) => row.label)).toEqual(['At least', 'Network fee', 'Network'])
    expect(rows.map((row) => row.value)).toEqual(['72.81 JUP', '0.000005 SOL', 'Solana'])
    expect(rows.map((row) => row.label)).not.toEqual(expect.arrayContaining(['You pay', 'You get ≈']))
  })

  it('shows the slippage limit and the price impact after the least you get, each with its info', () => {
    const rows = swapFacts({ ...base, impact: '0.12%', slippage: '0.5%' })
    expect(rows.map((row) => row.label)).toEqual([
      'At least',
      'Slippage limit',
      'Price impact',
      'Network fee',
      'Network',
    ])
    expect(rows[1]).toEqual({
      info: { body: copy.slippageInfo, title: 'Slippage limit' },
      label: 'Slippage limit',
      value: '0.5%',
    })
    expect(rows[2]).toEqual({
      info: { body: copy.impactInfo, title: 'Price impact' },
      label: 'Price impact',
      value: '0.12%',
    })
  })

  it('leaves out a limit the order did not carry instead of showing zero', () => {
    const rows = swapFacts({ ...base, impact: '0.12%', slippage: null })
    expect(rows.map((row) => row.label)).toEqual(['At least', 'Price impact', 'Network fee', 'Network'])
  })

  it('says both terms in Ukrainian with the glossary words', () => {
    const rows = swapFacts({ ...base, copy: SWAP_COPY.uk, impact: '0,1 %', slippage: '0,5 %' })
    expect(rows.map((row) => row.label)).toEqual([
      'Щонайменше',
      'Межа проковзування',
      'Вплив на ціну',
      'Комісія мережі',
      'Мережа',
    ])
  })

  it('adds the fee for a new token account with the same figure under its info, and the route under the network', () => {
    const rows = swapFacts({ ...base, impact: null, newAccountFee: '0.00203928 SOL', slippage: null })
    expect(rows.map((row) => row.label)).toEqual(['At least', 'Network fee', copy.factNewAccount, 'Network'])
    expect(rows[2]).toEqual({
      info: { body: copy.newAccountInfo('0.00203928 SOL'), title: copy.factNewAccount },
      label: copy.factNewAccount,
      value: '0.00203928 SOL',
    })
    expect(rows[3].info).toEqual({ body: `${copy.factRoute}: Meteora`, title: copy.factNetwork })
  })
})

describe('a small percent for the swap limits', () => {
  it('reads basis points and a fraction the way the order carries them', () => {
    // 50 basis points; a price impact of 0.0012 as a fraction.
    expect(formatFinePercent(50 / 100)).toBe('0.5%')
    expect(formatFinePercent(0.0012 * 100)).toBe('0.12%')
    expect(formatFinePercent(3)).toBe('3%')
  })

  it('never shows a tiny figure as none', () => {
    expect(formatFinePercent(0.004)).toBe('<0.01%')
    expect(formatFinePercent(0)).toBe('0%')
  })

  it('uses the local decimal mark and per cent sign', () => {
    // Ukrainian puts a narrow space before the per cent sign.
    expect(formatFinePercent(0.5, 'uk')).toBe('0,5\u202f%')
    expect(formatFinePercent(0.004, 'uk')).toBe('<0,01\u202f%')
    expect(formatFinePercent(0.5, 'de')).toMatch(/^0,5\s?%$/u)
  })

  it('says nothing about stocks where the person is while they are available: only a refusal speaks', () => {
    // The general sentence on where tokenized stocks are sold lives in the documents, not next to each stock.
    expect(swapFacts({ ...base, impact: null, slippage: null }).map((row) => row.label)).toEqual([
      'At least',
      'Network fee',
      'Network',
    ])
    for (const language of ['en', 'uk'] as const) {
      const words = Object.values(SWAP_COPY[language]).filter((value) => typeof value === 'string')
      expect(words.join(' ')).not.toMatch(/every country|кожній країні/)
    }
  })

  it('has its own sentence for stocks refused where the person is, in every language, never «another amount»', () => {
    for (const language of ['en', 'uk'] as const) {
      const here = SWAP_COPY[language]
      expect(here.stocksUnavailableHere).not.toBe(here.noRoute)
    }
    expect(SWAP_COPY.en.stocksUnavailableHere).not.toMatch(/amount|asset/i)
    expect(SWAP_COPY.uk.stocksUnavailableHere).not.toMatch(/сум|актив/i)
  })
})
