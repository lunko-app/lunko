import { describe, expect, it } from '@jest/globals'

import { formatFinePercent } from '@/features/market/util/format'
import { SWAP_COPY } from '@/features/swap/swap-copy'

import { detailsWanted, IMPACT_OPENS_DETAILS, SLIPPAGE_OPENS_DETAILS, swapFacts } from './swap-facts'

const copy = SWAP_COPY.en
const base = { atLeast: '72.81 JUP', copy, fee: '0.000005 SOL', newAccountFee: null, route: 'Meteora' }

describe('the facts under the swap cards', () => {
  it('keeps only the cost on the screen and folds the rest into the details', () => {
    const { details, shown } = swapFacts({ ...base, impact: null, slippage: null })
    expect(shown).toEqual([{ label: 'Network fee', value: '0.000005 SOL' }])
    expect(details.map((row) => row.label)).toEqual(['At least', 'Network'])
    expect(details.map((row) => row.value)).toEqual(['72.81 JUP', 'Solana'])
  })

  it('leaves out what the cards already say: the amount given and the amount got', () => {
    const { details, shown } = swapFacts({ ...base, impact: '0.12%', slippage: '0.5%' })
    const labels = [...shown, ...details].map((row) => row.label)
    expect(labels).not.toEqual(expect.arrayContaining(['You pay', 'You get ≈']))
  })

  it('puts the slippage limit and the price impact after the least you get, each with its info', () => {
    const { details } = swapFacts({ ...base, impact: '0.12%', slippage: '0.5%' })
    expect(details.map((row) => row.label)).toEqual(['At least', 'Slippage limit', 'Price impact', 'Network'])
    expect(details[1]).toEqual({
      info: { body: copy.slippageInfo, title: 'Slippage limit' },
      label: 'Slippage limit',
      value: '0.5%',
    })
    expect(details[2]).toEqual({
      info: { body: copy.impactInfo, title: 'Price impact' },
      label: 'Price impact',
      value: '0.12%',
    })
  })

  it('leaves out a limit the order did not carry instead of showing zero', () => {
    const { details } = swapFacts({ ...base, impact: '0.12%', slippage: null })
    expect(details.map((row) => row.label)).toEqual(['At least', 'Price impact', 'Network'])
  })

  it('says both terms in Ukrainian with the glossary words', () => {
    const { details, shown } = swapFacts({ ...base, copy: SWAP_COPY.uk, impact: '0,1 %', slippage: '0,5 %' })
    expect(shown.map((row) => row.label)).toEqual(['Комісія мережі'])
    expect(details.map((row) => row.label)).toEqual(['Щонайменше', 'Межа проковзування', 'Вплив на ціну', 'Мережа'])
  })

  it('shows the fee for a new token account next to the network fee, the same figure under its info', () => {
    const { details, shown } = swapFacts({ ...base, impact: null, newAccountFee: '0.00203928 SOL', slippage: null })
    expect(shown.map((row) => row.label)).toEqual(['Network fee', copy.factNewAccount])
    expect(shown[1]).toEqual({
      info: { body: copy.newAccountInfo('0.00203928 SOL'), title: copy.factNewAccount },
      label: copy.factNewAccount,
      value: '0.00203928 SOL',
    })
    expect(details[details.length - 1].info).toEqual({ body: `${copy.factRoute}: Meteora`, title: copy.factNetwork })
  })
})

describe('when the details open by themselves', () => {
  it('stays folded for an everyday swap', () => {
    expect(detailsWanted({ priceImpactPct: 0.0001, slippageBps: 20 })).toBe(false)
    expect(detailsWanted({ priceImpactPct: null, slippageBps: null })).toBe(false)
    expect(detailsWanted({ priceImpactPct: 0.0099, slippageBps: SLIPPAGE_OPENS_DETAILS })).toBe(false)
  })

  it('opens when the trade itself moves the price by 1 % or more', () => {
    expect(detailsWanted({ priceImpactPct: IMPACT_OPENS_DETAILS, slippageBps: 20 })).toBe(true)
    expect(detailsWanted({ priceImpactPct: 0.05, slippageBps: null })).toBe(true)
  })

  it('opens when the slippage limit is wider than 2 %', () => {
    expect(detailsWanted({ priceImpactPct: null, slippageBps: SLIPPAGE_OPENS_DETAILS + 1 })).toBe(true)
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
    const { details, shown } = swapFacts({ ...base, impact: null, slippage: null })
    expect([...shown, ...details].map((row) => row.label)).toEqual(['Network fee', 'At least', 'Network'])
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
