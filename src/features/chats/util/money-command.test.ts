import { describe, expect, it } from '@jest/globals'

import { formatCommandAmount, parseMoneyCommand } from './money-command'

describe('parseMoneyCommand (T-149, P-15 (7), C-65)', () => {
  it('recognizes buy commands across all 14 UI languages with dot and comma decimals', () => {
    const cases: readonly [string, string, string][] = [
      ['buy 0.1 SOL', '0.1', 'SOL'], // en
      ['купи 0,1 SOL', '0.1', 'SOL'], // uk
      ['купить 100 SKR', '100', 'SKR'], // ru
      ['kup 0,05 NVDAx', '0.05', 'NVDAx'], // pl
      ['pirk 0,25 SOL', '0.25', 'SOL'], // lt
      ['pērc 10 USDC', '10', 'USDC'], // lv
      ['osta 0,5 SOL', '0.5', 'SOL'], // et
      ['kaufe 0,1 SOL', '0.1', 'SOL'], // de
      ['achète 2,5 SOL', '2.5', 'SOL'], // fr
      ['compra 0.1 SOL', '0.1', 'SOL'], // es
      ['comprar 15 SKR', '15', 'SKR'], // pt
      ['0,1 SOL satın al', '0.1', 'SOL'], // tr (SOV)
      ['beli 0.1 SOL', '0.1', 'SOL'], // id
      ['mua 0,1 SOL', '0.1', 'SOL'], // vi
    ]

    for (const [input, expectedAmount, expectedSymbol] of cases) {
      const parsed = parseMoneyCommand(input)
      expect(parsed).not.toBeNull()
      expect(parsed?.kind).toBe('buy')
      expect(parsed?.amount).toBe(expectedAmount)
      expect(parsed?.assetQuery).toBe(expectedSymbol)
      expect(parsed?.mint).toBeTruthy()
      expect(parsed?.recipientHandle).toBeNull()
    }
  })

  it('recognizes sell commands across all 14 UI languages', () => {
    const cases: readonly [string, string, string][] = [
      ['sell 0.5 SOL', '0.5', 'SOL'],
      ['продай 100 SKR', '100', 'SKR'],
      ['продать 0,2 NVDAx', '0.2', 'NVDAx'],
      ['sprzedaj 5 USDC', '5', 'USDC'],
      ['parduok 1 SOL', '1', 'SOL'],
      ['pārdod 2,5 SOL', '2.5', 'SOL'],
      ['müü 10 SKR', '10', 'SKR'],
      ['verkaufe 0,1 SOL', '0.1', 'SOL'],
      ['vends 3 SOL', '3', 'SOL'],
      ['vende 0.25 SOL', '0.25', 'SOL'],
      ['vender 50 SKR', '50', 'SKR'],
      ['100 SKR sat', '100', 'SKR'],
      ['jual 0.1 SOL', '0.1', 'SOL'],
      ['bán 0,1 SOL', '0.1', 'SOL'],
    ]

    for (const [input, expectedAmount, expectedSymbol] of cases) {
      const parsed = parseMoneyCommand(input)
      expect(parsed).not.toBeNull()
      expect(parsed?.kind).toBe('sell')
      expect(parsed?.amount).toBe(expectedAmount)
      expect(parsed?.assetQuery).toBe(expectedSymbol)
    }
  })

  it('recognizes send commands across all 14 UI languages with optional @handle', () => {
    const cases: readonly [string, string, string, string | null][] = [
      ['send 5 USDC @olena_ua', '5', 'USDC', 'olena_ua'], // en
      ['send 0.1 SOL to @plavutsky89', '0.1', 'SOL', 'plavutsky89'],
      ['надішли 5 USDC @olena_ua', '5', 'USDC', 'olena_ua'], // uk
      ['перекажи 0,1 SOL', '0.1', 'SOL', null],
      ['отправь 10 USDC @friend_1', '10', 'USDC', 'friend_1'], // ru
      ['wyślij 5 USDC do @marek', '5', 'USDC', 'marek'], // pl
      ['išsiųsk 5 USDC @linas', '5', 'USDC', 'linas'], // lt
      ['nosūti 5 USDC @janis', '5', 'USDC', 'janis'], // lv
      ['saada 5 USDC @kati', '5', 'USDC', 'kati'], // et
      ['schick 5 USDC an @lukas', '5', 'USDC', 'lukas'], // de
      ['envoie 5 USDC à @claire', '5', 'USDC', 'claire'], // fr
      ['envía 5 USDC a @mateo', '5', 'USDC', 'mateo'], // es
      ['envia 5 USDC para @sofia', '5', 'USDC', 'sofia'], // pt
      ["@emre'ye 5 USDC gönder", '5', 'USDC', 'emre'], // tr (SOV + dative)
      ['kirim 5 USDC ke @budi', '5', 'USDC', 'budi'], // id
      ['gửi 5 USDC cho @minh', '5', 'USDC', 'minh'], // vi
    ]

    for (const [input, expectedAmount, expectedSymbol, expectedHandle] of cases) {
      const parsed = parseMoneyCommand(input)
      expect(parsed).not.toBeNull()
      expect(parsed?.kind).toBe('send')
      expect(parsed?.amount).toBe(expectedAmount)
      expect(parsed?.assetQuery).toBe(expectedSymbol)
      expect(parsed?.recipientHandle).toBe(expectedHandle)
    }
  })

  it('supports asset-only buy/sell shortcuts ("buy SOL", "купи NVDAx") and Lunko-prefixed drafts', () => {
    expect(parseMoneyCommand('buy SOL')).toMatchObject({
      amount: null,
      assetQuery: 'SOL',
      kind: 'buy',
      mint: 'So11111111111111111111111111111111111111112',
    })
    expect(parseMoneyCommand('купи NVDAx')).toMatchObject({
      amount: null,
      assetQuery: 'NVDAx',
      kind: 'buy',
      mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
    })
    expect(parseMoneyCommand('Lunko, купи 0,1 SOL')).toMatchObject({
      amount: '0.1',
      assetQuery: 'SOL',
      kind: 'buy',
    })
    expect(parseMoneyCommand('@lunko buy 2 AAPLx')).toMatchObject({
      amount: '2',
      assetQuery: 'AAPLx',
      kind: 'buy',
      mint: 'XsbEhLAtcf6HdfpFZ5XRjfBNDTNs2PadEESRoHkL4qz',
    })
    expect(parseMoneyCommand('buy 0.1 SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3')).toMatchObject({
      amount: '0.1',
      assetQuery: 'SKR',
      kind: 'buy',
      mint: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3',
    })
  })

  it('never matches ordinary conversation, zero amounts, or multiline messages', () => {
    const nonCommands = [
      '',
      'Привіт, як справи?',
      'купи молоко і хліб',
      'купи 2 хлібини',
      'buy milk',
      'buy 2 tickets',
      'send 3 photos',
      'send photo to @olena_ua',
      'schick 2 bilder',
      'compra 2 entradas',
      'buy 0 SOL',
      'купи 0,000 SOL',
      'надішли 0 USDC @olena_ua',
      'Lunko, check SKR',
      'buy 0.1 SOL\nand tell me tomorrow',
    ]

    for (const text of nonCommands) {
      expect(parseMoneyCommand(text)).toBeNull()
    }
  })

  it('formats command amounts with the active UI language decimal mark', () => {
    expect(formatCommandAmount('0.1', 'uk')).toBe('0,1')
    expect(formatCommandAmount('0.1', 'en')).toBe('0.1')
    expect(formatCommandAmount('0.05', 'de')).toBe('0,05')
  })
})
