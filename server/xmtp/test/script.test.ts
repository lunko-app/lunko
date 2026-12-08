// Mia's script (script.ts, DECISIONS C-113): never in the reader's own language. English to a reader
// of Ukrainian or of any other language, Ukrainian to a reader of English; the same lines in both,
// with names and tickers in Latin letters. And no Japanese left anywhere in her scenario.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { greeting, helloReader } from '../money.ts'
import { type AskLine, helloLanguage, type Script, SCRIPTS, writesFor } from '../script.ts'

const REAL: AskLine = { amount: '0.1', currency: 'USDC', kind: 'real' }
const PRACTICE: AskLine = { amount: '0.001', currency: 'SOL', kind: 'practice' }

/** Every line of a script as she sends it, both requests included. */
const linesOf = (script: Script) => [
  script.hello,
  script.asset,
  script.card,
  script.request(PRACTICE),
  script.request(REAL),
  script.thanks,
  script.notYet,
  script.notToMe,
  script.refunded,
  script.offScript,
]

/** The script she greets with, for the app's "Say hi", in a conversation with no greeting of hers yet. */
const scriptFor = (hello: string) => SCRIPTS[writesFor(helloReader(hello)) ?? 'en']

const CYRILLIC = /\p{Script=Cyrillic}/u
const LATIN_LETTER = /\p{Script=Latin}/u
/**
 * The first Japanese character of a text, or null: Japanese punctuation, kana, kanji and the half- and
 * full-width forms. By code point, so this file holds none of them itself.
 */
function firstJapanese(text: string): string | null {
  const ranges = [
    [0x3000, 0x30ff],
    [0x3400, 0x4dbf],
    [0x4e00, 0x9fff],
    [0xff01, 0xff9f],
  ]
  for (const character of text) {
    const code = character.codePointAt(0) ?? 0
    if (ranges.some(([from = 0, to = 0]) => code >= from && code <= to)) return character
  }
  return null
}

describe("Mia writes in another language than the reader's", () => {
  it('writes English to a reader of Ukrainian', () => {
    const script = scriptFor('lunko://hello/solana?lang=uk')
    assert.equal(script, SCRIPTS.en)
    for (const line of linesOf(script)) assert.doesNotMatch(line, CYRILLIC, line)
    assert.match(script.hello, /\bDemo bot\b/)
    assert.match(script.hello, /This is a conversation with the LUNKO server\./)
  })

  it('writes Ukrainian to a reader of English', () => {
    const script = scriptFor('lunko://hello/solana?lang=en')
    assert.equal(script, SCRIPTS.uk)
    for (const line of linesOf(script)) assert.match(line, CYRILLIC, line)
    assert.match(script.hello, /Демо-бот/)
    assert.match(script.hello, /Це розмова з сервером LUNKO\./)
  })

  it('writes English to a reader of any other language; a region or capitals change nothing', () => {
    for (const hello of [
      'lunko://hello/solana?lang=de',
      'lunko://hello/solana-devnet?lang=pl',
      'lunko://hello/solana?lang=uk-UA',
      'lunko://hello/solana?lang=UK',
    ]) {
      assert.equal(scriptFor(hello), SCRIPTS.en, hello)
    }
    for (const hello of ['lunko://hello/solana?lang=en-GB', 'lunko://hello/solana-devnet?lang=EN']) {
      assert.equal(scriptFor(hello), SCRIPTS.uk, hello)
    }
  })

  it('knows no reader from a greeting that names no language: the conversation keeps its language, else English', () => {
    for (const hello of ['lunko://hello/solana', 'lunko://hello/solana-devnet', '👋', 'hi', 'Привіт']) {
      assert.equal(helloReader(hello), null, hello)
      assert.equal(writesFor(helloReader(hello)), null, hello)
    }
    assert.equal(scriptFor('lunko://hello/solana'), SCRIPTS.en)
  })

  it('keeps the money of the greeting whatever the language, and takes no other form', () => {
    assert.equal(greeting('lunko://hello/solana?lang=en'), 'real')
    assert.equal(greeting(' lunko://hello/solana-devnet?lang=uk\n'), 'practice')
    for (const bad of [
      'lunko://hello/solana?lang=',
      'lunko://hello/solana?lang=ukrainian',
      'lunko://hello/solana?lang=uk&x=1',
      'lunko://hello/solana?lang=u',
      'lunko://hello/solana?x=1',
      'lunko://hello/ethereum?lang=uk',
    ]) {
      assert.equal(greeting(bad), null, bad)
      assert.equal(helloReader(bad), null, bad)
    }
  })
})

describe('the two scripts say the same', () => {
  it('names and tickers stay in Latin letters and are never inflected', () => {
    for (const language of ['en', 'uk'] as const) {
      for (const line of linesOf(SCRIPTS[language])) {
        assert.doesNotMatch(line, /(?:Mia|LUNKO|SOL|USDC|SKR)\p{L}/u, line)
        assert.doesNotMatch(line, /Міа|Мія|Лунко|ЛУНКО|СОЛ|ЮСДС|ЮЕСДІСІ/iu, line)
      }
      assert.match(SCRIPTS[language].hello, /\bMia\b/)
      assert.equal(SCRIPTS[language].hello.match(/LUNKO/g)?.length, 2)
    }
    assert.ok(SCRIPTS.uk.request({ amount: '10', currency: 'SKR', kind: 'real' }).includes(' 10 SKR.'))
  })

  it('asks for the amount: practice money is not real, real money she sends back (CLAIMS.md)', () => {
    assert.equal(
      SCRIPTS.en.request(PRACTICE),
      "Please send 0.001 SOL. This money is not real. I'll reply as soon as the payment arrives.",
    )
    assert.equal(
      SCRIPTS.en.request(REAL),
      "Please send 0.1 USDC. It is real money, and I'll send it back to your wallet. I'll reply as soon as the payment arrives.",
    )
    // Ukrainian writes a decimal comma.
    assert.equal(
      SCRIPTS.uk.request(PRACTICE),
      'Надішли, будь ласка, 0,001 SOL. Це не справжні гроші. Щойно платіж надійде, я відповім.',
    )
    assert.equal(
      SCRIPTS.uk.request(REAL),
      'Надішли, будь ласка, 0,1 USDC. Гроші справжні, і я поверну їх у твій гаманець. Щойно платіж надійде, я відповім.',
    )
  })

  it('promises no timing for money and calls no one to buy (CLAIMS.md, "Mia about money")', () => {
    assert.equal(SCRIPTS.en.asset, "What do you think of this coin? Let's check it first.")
    assert.equal(SCRIPTS.uk.asset, 'Що думаєш про цю монету? Давай спершу її перевіримо.')
    for (const language of ['en', 'uk'] as const) {
      for (const line of linesOf(SCRIPTS[language])) {
        assert.doesNotMatch(line, /straight|immediately|instantly|right away|одразу|негайно|миттєво|відразу/iu, line)
        assert.doesNotMatch(line, /talking about|everyone|buy|багато говорять|всі |купи/iu, line)
      }
    }
  })

  it('says her replies are written in advance, and never calls her AI', () => {
    assert.match(SCRIPTS.en.hello, /My replies are written in advance\./)
    assert.match(SCRIPTS.uk.hello, /Мої відповіді написані заздалегідь\./)
    for (const language of ['en', 'uk'] as const) {
      for (const line of linesOf(SCRIPTS[language])) assert.doesNotMatch(line, /\bAI\b|\bШІ\b|штучн/iu, line)
    }
  })

  it('never asks to pay again while the money is not seen, and says a refund with no first person and no amount', () => {
    assert.doesNotMatch(SCRIPTS.en.notYet, /send|pay/i)
    assert.doesNotMatch(SCRIPTS.uk.notYet, /надішли|заплати|оплати/iu)
    assert.doesNotMatch(SCRIPTS.en.refunded, /\d|\bI\b|\bmy\b/i)
    assert.doesNotMatch(SCRIPTS.uk.refunded, /\d|(?:^|\s)(?:я|мені|мій)(?:\s|$)/iu)
  })

  it('has no Latin words in Ukrainian beyond the names and tickers', () => {
    for (const line of linesOf(SCRIPTS.uk)) {
      const rest = line.replace(/\b(?:Mia|LUNKO|SOL|USDC|SKR)\b/g, '')
      assert.doesNotMatch(rest, LATIN_LETTER, line)
    }
  })

  it('tells her two greetings apart, so a conversation keeps its language across a restart', () => {
    assert.notEqual(SCRIPTS.en.hello, SCRIPTS.uk.hello)
    assert.equal(helloLanguage(SCRIPTS.en.hello), 'en')
    assert.equal(helloLanguage(SCRIPTS.uk.hello), 'uk')
    for (const other of ['hi', '', SCRIPTS.en.asset, ` ${SCRIPTS.uk.hello}`]) assert.equal(helloLanguage(other), null)
  })
})

describe('no Japanese is left in her scenario', () => {
  it('in any source, test or note of the messaging server and Mia', () => {
    const root = join(import.meta.dirname, '..')
    const files = [
      ...readdirSync(root).filter((name) => /\.(ts|md)$/.test(name)),
      ...readdirSync(join(root, 'test')).map((name) => join('test', name)),
    ]
    assert.ok(files.includes('mia.ts') && files.includes('script.ts') && files.includes('money.ts'))
    for (const file of files) assert.equal(firstJapanese(readFileSync(join(root, file), 'utf8')), null, file)
    // The check itself finds them.
    assert.equal(firstJapanese(`hello ${String.fromCodePoint(0x3053)}`), String.fromCodePoint(0x3053))
    assert.equal(firstJapanese(String.fromCodePoint(0x6f22)), String.fromCodePoint(0x6f22))
    assert.equal(firstJapanese('Привіт, Mia. 0,1 USDC'), null)
  })
})
