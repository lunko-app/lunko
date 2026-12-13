import { describe, expect, it } from '@jest/globals'

import { UI_LANGUAGES, type UiLanguage } from '@/i18n/languages'

import { commandAmountFor, formatCommandAmount, type ParsedMoneyCommand, parseMoneyCommand } from './money-command'

describe('parseMoneyCommand', () => {
  it('recognizes buy commands across all 14 UI languages with dot and comma decimals', () => {
    const cases: readonly [string, UiLanguage, string, string][] = [
      ['buy 0.1 SOL', 'en', '0.1', 'SOL'],
      ['купи 0,1 SOL', 'uk', '0.1', 'SOL'],
      ['купить 100 SKR', 'ru', '100', 'SKR'],
      ['kup 0,05 NVDAx', 'pl', '0.05', 'NVDAx'],
      ['pirk 0,25 SOL', 'lt', '0.25', 'SOL'],
      ['pērc 10 USDC', 'lv', '10', 'USDC'],
      ['osta 0,5 SOL', 'et', '0.5', 'SOL'],
      ['kaufe 0,1 SOL', 'de', '0.1', 'SOL'],
      ['achète 2,5 SOL', 'fr', '2.5', 'SOL'],
      ['compra 0.1 SOL', 'es', '0.1', 'SOL'],
      ['comprar 15 SKR', 'pt', '15', 'SKR'],
      ['0,1 SOL satın al', 'tr', '0.1', 'SOL'], // SOV
      ['beli 0.1 SOL', 'id', '0.1', 'SOL'],
      ['mua 0,1 SOL', 'vi', '0.1', 'SOL'],
    ]

    for (const [input, lang, expectedAmount, expectedSymbol] of cases) {
      const parsed = parseMoneyCommand(input, lang)
      expect(parsed).not.toBeNull()
      expect(parsed?.kind).toBe('buy')
      expect(parsed?.amount).toBe(expectedAmount)
      expect(parsed?.assetQuery).toBe(expectedSymbol)
      expect(parsed?.mint).toBeTruthy()
      expect(parsed?.recipientHandle).toBeNull()
    }
  })

  it('recognizes sell commands across all 14 UI languages', () => {
    const cases: readonly [string, UiLanguage, string, string][] = [
      ['sell 0.5 SOL', 'en', '0.5', 'SOL'],
      ['продай 100 SKR', 'uk', '100', 'SKR'],
      ['продать 0,2 NVDAx', 'ru', '0.2', 'NVDAx'],
      ['sprzedaj 5 USDC', 'pl', '5', 'USDC'],
      ['parduok 1 SOL', 'lt', '1', 'SOL'],
      ['pārdod 2,5 SOL', 'lv', '2.5', 'SOL'],
      ['müü 10 SKR', 'et', '10', 'SKR'],
      ['verkaufe 0,1 SOL', 'de', '0.1', 'SOL'],
      ['vends 3 SOL', 'fr', '3', 'SOL'],
      ['vende 0.25 SOL', 'es', '0.25', 'SOL'],
      ['vender 50 SKR', 'pt', '50', 'SKR'],
      ['100 SKR sat', 'tr', '100', 'SKR'],
      ['jual 0.1 SOL', 'id', '0.1', 'SOL'],
      ['bán 0,1 SOL', 'vi', '0.1', 'SOL'],
    ]

    for (const [input, lang, expectedAmount, expectedSymbol] of cases) {
      const parsed = parseMoneyCommand(input, lang)
      expect(parsed).not.toBeNull()
      expect(parsed?.kind).toBe('sell')
      expect(parsed?.amount).toBe(expectedAmount)
      expect(parsed?.assetQuery).toBe(expectedSymbol)
    }
  })

  it('recognizes send commands across all 14 UI languages with optional @handle', () => {
    const cases: readonly [string, UiLanguage, string, string, string | null][] = [
      ['send 5 USDC @olena_ua', 'en', '5', 'USDC', 'olena_ua'],
      ['send 0.1 SOL to @plavutsky89', 'en', '0.1', 'SOL', 'plavutsky89'],
      ['надішли 5 USDC @olena_ua', 'uk', '5', 'USDC', 'olena_ua'],
      ['перекажи 0,1 SOL', 'uk', '0.1', 'SOL', null],
      ['отправь 10 USDC @friend_1', 'ru', '10', 'USDC', 'friend_1'],
      ['wyślij 5 USDC do @marek', 'pl', '5', 'USDC', 'marek'],
      ['išsiųsk 5 USDC @linas', 'lt', '5', 'USDC', 'linas'],
      ['nosūti 5 USDC @janis', 'lv', '5', 'USDC', 'janis'],
      ['saada 5 USDC @kati', 'et', '5', 'USDC', 'kati'],
      ['schick 5 USDC an @lukas', 'de', '5', 'USDC', 'lukas'],
      ['envoie 5 USDC à @claire', 'fr', '5', 'USDC', 'claire'],
      ['envía 5 USDC a @mateo', 'es', '5', 'USDC', 'mateo'],
      ['envia 5 USDC para @sofia', 'pt', '5', 'USDC', 'sofia'],
      ["@emre'ye 5 USDC gönder", 'tr', '5', 'USDC', 'emre'], // SOV + dative
      ['kirim 5 USDC ke @budi', 'id', '5', 'USDC', 'budi'],
      ['gửi 5 USDC cho @minh', 'vi', '5', 'USDC', 'minh'],
    ]

    for (const [input, lang, expectedAmount, expectedSymbol, expectedHandle] of cases) {
      const parsed = parseMoneyCommand(input, lang)
      expect(parsed).not.toBeNull()
      expect(parsed?.kind).toBe('send')
      expect(parsed?.amount).toBe(expectedAmount)
      expect(parsed?.assetQuery).toBe(expectedSymbol)
      expect(parsed?.recipientHandle).toBe(expectedHandle)
    }
  })

  it('supports asset-only buy/sell shortcuts ("buy SOL", "купи NVDAx") and Lunko-prefixed drafts', () => {
    expect(parseMoneyCommand('buy SOL', 'en')).toMatchObject({
      amount: null,
      assetQuery: 'SOL',
      kind: 'buy',
      mint: 'So11111111111111111111111111111111111111112',
    })
    expect(parseMoneyCommand('купи NVDAx', 'uk')).toMatchObject({
      amount: null,
      assetQuery: 'NVDAx',
      kind: 'buy',
      mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
    })
    expect(parseMoneyCommand('Lunko, купи 0,1 SOL', 'uk')).toMatchObject({
      amount: '0.1',
      assetQuery: 'SOL',
      kind: 'buy',
    })
    expect(parseMoneyCommand('@lunko buy 2 AAPLx', 'en')).toMatchObject({
      amount: '2',
      assetQuery: 'AAPLx',
      kind: 'buy',
      mint: 'XsbEhLAtcf6HdfpFZ5XRjfBNDTNs2PadEESRoHkL4qz',
    })
    expect(parseMoneyCommand('buy 0.1 SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3', 'en')).toMatchObject({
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
      for (const lang of UI_LANGUAGES) expect(parseMoneyCommand(text, lang)).toBeNull()
    }
  })

  it('reads the amount the way the person’s language writes numbers', () => {
    // A mark before three digits: thousands where the language groups with it, decimals where it does not.
    expect(parseMoneyCommand('send 1,500 USDC to @bob_1', 'en')).toMatchObject({
      amount: '1500',
      amountUnclear: false,
      kind: 'send',
      recipientHandle: 'bob_1',
    })
    expect(parseMoneyCommand('надішли 1,500 USDC @bob_1', 'uk')).toMatchObject({ amount: '1.5', amountUnclear: false })
    expect(parseMoneyCommand('sende 1.500 USDC an @bob_1', 'de')).toMatchObject({ amount: '1500' })
    expect(parseMoneyCommand('kaufe 1,500 SOL', 'de')).toMatchObject({ amount: '1.5' })
    expect(parseMoneyCommand('buy 1.500 SOL', 'en')).toMatchObject({ amount: '1.5' })
    expect(parseMoneyCommand('mua 150.000 SKR', 'vi')).toMatchObject({ amount: '150000', kind: 'buy' })
    // Thousands the text groups for itself.
    expect(parseMoneyCommand('send 1,500,000 SKR', 'en')).toMatchObject({ amount: '1500000' })
    expect(parseMoneyCommand('надішли 1.500.000 SKR', 'uk')).toMatchObject({ amount: '1500000' })
    expect(parseMoneyCommand('buy 1,500.25 USDC', 'en')).toMatchObject({ amount: '1500.25' })
    expect(parseMoneyCommand('kaufe 1.500,25 USDC', 'de')).toMatchObject({ amount: '1500.25' })
    // A leading zero is never a thousands group.
    expect(parseMoneyCommand('buy 0,500 SOL', 'en')).toMatchObject({ amount: '0.5' })
    expect(parseMoneyCommand('kaufe 0.500 SOL', 'de')).toMatchObject({ amount: '0.5' })
    // Two readings: the command stays, the amount is not filled in, and the card asks for it.
    expect(parseMoneyCommand('надішли 1.500 USDC @bob_1', 'uk')).toMatchObject({
      amount: null,
      amountUnclear: true,
      assetQuery: 'USDC',
      kind: 'send',
      recipientHandle: 'bob_1',
    })
    expect(parseMoneyCommand('kup 1.500 SOL', 'pl')).toMatchObject({ amount: null, amountUnclear: true, kind: 'buy' })
    expect(parseMoneyCommand('achète SOL 2.500', 'fr')).toMatchObject({ amount: null, amountUnclear: true })
    expect(parseMoneyCommand('buy SOL', 'en')).toMatchObject({ amount: null, amountUnclear: false })
    for (const lang of UI_LANGUAGES) {
      expect(parseMoneyCommand('buy 0,1 SOL', lang)).toMatchObject({ amount: '0.1', amountUnclear: false })
      expect(parseMoneyCommand('buy 0.1 SOL', lang)).toMatchObject({ amount: '0.1', amountUnclear: false })
      expect(parseMoneyCommand('send 1500 USDC', lang)).toMatchObject({ amount: '1500', amountUnclear: false })
      expect(parseMoneyCommand('send 1,2,3 USDC', lang)).toBeNull()
      expect(parseMoneyCommand('send 0,000 USDC', lang)).toBeNull()
      expect(parseMoneyCommand('send 0.000 USDC', lang)).toBeNull()
    }
  })

  it('reads the amount in the verb’s language too, and asks for it when the two read it differently', () => {
    // A command may be written in another language than the interface's: both readings must agree.
    const unclear: readonly [string, UiLanguage][] = [
      ['надішли 1,500 USDC @olena', 'en'], // English 1500, Ukrainian 1.5
      ['send 1.500 USDC', 'de'], // English 1.5, German 1500
      ['buy 1.000 SOL', 'de'],
      ['купи 1,000 SOL', 'en'],
      ['mua 150.000 SKR', 'en'],
      ['kirim 1.500 USDC', 'en'],
      ['sende 1.500 USDC', 'en'],
      ['1.500 SOL al', 'en'], // Turkish word order: English 1.5, Turkish 1500
      ['@ali 1.500 USDC gönder', 'en'],
    ]
    for (const [input, lang] of unclear) {
      expect([input, lang, parseMoneyCommand(input, lang)]).toEqual([
        input,
        lang,
        expect.objectContaining({ amount: null, amountUnclear: true }),
      ])
    }
    const agreed: readonly [string, UiLanguage, string][] = [
      ['надішли 1,500 USDC @olena', 'uk', '1.5'],
      ['купи 1,500 SOL', 'ru', '1.5'], // «купи» is Ukrainian and Russian: both write 1,5 alike
      ['надішли 1,5 USDC @olena', 'en', '1.5'], // no three digits after the mark: one reading everywhere
      ['send 1,500 USDC', 'en', '1500'],
      ['compra 1.500 SOL', 'es', '1500'], // «compra» is Spanish and Portuguese
      ['compra 1.500 SOL', 'pt', '1500'],
      ['send 1,500,000 USDC', 'de', '1500000'], // a repeated mark groups in every language
      ['mua 150.000 SKR', 'id', '150000'], // Vietnamese and Indonesian write numbers alike
      ['kirim 1.500 USDC', 'vi', '1500'],
      ['send 0.500 SOL', 'de', '0.5'], // a leading zero is never a thousands group
      ['1.500 SOL al', 'tr', '1500'],
    ]
    for (const [input, lang, amount] of agreed) {
      expect([input, lang, parseMoneyCommand(input, lang)]).toEqual([
        input,
        lang,
        expect.objectContaining({ amount, amountUnclear: false }),
      ])
    }
  })

  it('fills a transfer card only with an amount the currency can carry', () => {
    const read = (text: string, lang: UiLanguage = 'en') => parseMoneyCommand(text, lang) as ParsedMoneyCommand
    // More places than USDC has: the bar says the amount could not be read, and the card asks for it.
    expect(commandAmountFor(read('send 1.1234567 USDC'), 6)).toEqual({ amount: null, unclear: true })
    expect(commandAmountFor(read('send 1.123456 USDC'), 6)).toEqual({ amount: '1.123456', unclear: false })
    expect(commandAmountFor(read('send 0.000000001 SOL'), 9)).toEqual({ amount: '0.000000001', unclear: false })
    expect(commandAmountFor(read('send 1,500 USDC'), 6)).toEqual({ amount: '1500', unclear: false })
    expect(commandAmountFor(read('send 1.500 USDC', 'de'), 6)).toEqual({ amount: null, unclear: true })
    expect(commandAmountFor(read('buy SOL'), 9)).toEqual({ amount: null, unclear: false })
  })

  it('formats command amounts with the active UI language decimal mark', () => {
    expect(formatCommandAmount('0.1', 'uk')).toBe('0,1')
    expect(formatCommandAmount('0.1', 'en')).toBe('0.1')
    expect(formatCommandAmount('0.05', 'de')).toBe('0,05')
  })
})
