import { describe, expect, it } from '@jest/globals'

import { splitPieces, translateKeeping } from './translation-pieces'

/**
 * A stand-in for the translator that does what ML Kit once did to a message («1 SOL» became «1 соль»): it
 * translates the words it knows and bends tickers, amounts, names, links and emoji whenever it sees them.
 */
const WORDS: Record<string, string> = {
  'look at this': 'подивись на це',
  'send me': 'надішли мені',
  thanks: 'дякую',
  'を送ってください。': 'надішли, будь ласка.',
  'このお金は本物ではありません。': 'Ці гроші не справжні.',
}

function bend(text: string): string {
  let out = text
  for (const [from, to] of Object.entries(WORDS)) out = out.split(from).join(to)
  return out
    .replace(/SOL/g, 'соль')
    .replace(/USDC/g, 'доларів')
    .replace(/NVDAx/g, 'Nvidia')
    .replace(/(\d)\.(\d)/g, '$1,$2')
    .replace(/@(\w+)/g, '@ $1')
    .replace(/lunko:\/\/\S+/g, 'lunko://переклад')
    .replace(/https:\/\/\S+/g, 'https://переклад')
    .replace(/👋|🚀/gu, '')
}

function engine() {
  const calls: string[] = []
  const translate = (text: string) => {
    calls.push(text)
    return Promise.resolve({ ms: 1, text: bend(text) })
  }
  return { calls, translate }
}

describe('translateKeeping', () => {
  it('keeps the amount and the token of a Japanese payment line', async () => {
    const { translate } = engine()
    const done = await translateKeeping('0.001 SOL を送ってください。このお金は本物ではありません。', 'uk', translate)
    expect(done.text).toBe('0.001 SOL надішли, будь ласка. Ці гроші не справжні.')
  })

  it('keeps "5 USDC" in an English line', async () => {
    const { translate } = engine()
    const done = await translateKeeping('send me 5 USDC', 'uk', translate)
    expect(done.text).toBe('надішли мені 5 USDC')
  })

  it('keeps an @name, links, a tokenized stock and emoji', async () => {
    const { translate } = engine()
    const text = '@olena_k look at this 👋 lunko://asset/solana/BONK https://lunko.app/x. NVDAx 🚀 thanks'
    const done = await translateKeeping(text, 'uk', translate)
    expect(done.text).toBe('@olena_k подивись на це 👋 lunko://asset/solana/BONK https://lunko.app/x. NVDAx 🚀 дякую')
  })

  it('sends a whole sentence when the translator leaves its protected parts as they are', async () => {
    const calls: string[] = []
    const keepsThem = (text: string) => {
      calls.push(text)
      return Promise.resolve({ ms: 1, text: 'Будь ласка, надішли 0.001 SOL.' })
    }
    const done = await translateKeeping('0.001 SOL を送ってください。', 'uk', keepsThem)
    expect(done.text).toBe('Будь ласка, надішли 0.001 SOL.')
    expect(calls).toEqual(['0.001 SOL を送ってください。'])
  })

  it('never glues a translated word to a kept one when the source has no spaces', async () => {
    const translate = (text: string) =>
      Promise.resolve({ ms: 1, text: text === '私は' ? 'Я' : text === 'のボットです。' ? '— бот.' : `?${text}` })
    const done = await translateKeeping('私はLUNKOのボットです。', 'uk', (text) =>
      // Bends LUNKO when it sees the whole sentence, so the pieces are translated one by one.
      text.includes('LUNKO') ? Promise.resolve({ ms: 1, text: 'Я Лунко бот.' }) : translate(text),
    )
    expect(done.text).toBe('Я LUNKO — бот.')
  })

  it('asks nothing of the translator when there are no words to translate', async () => {
    const { calls, translate } = engine()
    const done = await translateKeeping('5 USDC 🚀', 'uk', translate)
    expect(done.text).toBe('5 USDC 🚀')
    expect(calls).toEqual([])
  })
})

describe('splitPieces', () => {
  it('marks tickers, amounts, names, links and emoji as kept, and words as words', () => {
    const pieces = splitPieces('send @mia_demo 0.5 SKR and $12.50 USDT ✅ at https://lunko.app now')
    expect(pieces.filter((piece) => piece.kind === 'keep').map((piece) => piece.text)).toEqual([
      '@mia_demo',
      '0.5',
      'SKR',
      '$12.50',
      'USDT',
      '✅',
      'https://lunko.app',
    ])
    expect(pieces.map((piece) => piece.text).join('')).toBe(
      'send @mia_demo 0.5 SKR and $12.50 USDT ✅ at https://lunko.app now',
    )
  })

  it('leaves ordinary capitalised words and a one-letter capital to the translator', () => {
    const kept = splitPieces('I told Olena about Solana').filter((piece) => piece.kind === 'keep')
    expect(kept).toEqual([])
  })
})
