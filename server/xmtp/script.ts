// Mia's script (DECISIONS H-02 step 4, H-03, C-113): lines written in advance, without AI.
//
// She always writes in another language than the reader's, so the reader sees the translation on
// their own phone (A-05), with the original a tap away: English to a reader of any other language,
// Ukrainian to a reader of English. Names and tickers (Mia, LUNKO, SOL, USDC, SKR) stay in Latin
// letters and are never inflected, in both languages.
//
// The app's "Say hi" names the language the person reads: lunko://hello/solana?lang=uk (money.ts).
// A greeting without it (an older app, a typed "hi") keeps the language she already writes in here,
// else English.
//
// Translation on a phone does best with short, plain sentences. Left out on purpose: "token" (the
// app calls it a coin), a first person past tense (Ukrainian needs a gender for it), an amount after
// "receive". notYet never asks to pay again: a second payment is the one mistake a person cannot undo
// here. refunded is sent only once the refund is confirmed on the chain: a fact, never a promise, with
// no first person and no amount.

import type { MoneyAsk } from './money.ts'

export type ScriptLanguage = 'en' | 'uk'

/** What a payment request line needs: the money, as the request writes it. */
export type AskLine = Pick<MoneyAsk, 'kind' | 'amount' | 'currency'>

export interface Script {
  /** "Demo bot" and the server line (H-03), and that her replies are written in advance. */
  hello: string
  /** Before the card of the coin she shares. */
  asset: string
  /** The answer to a card a person sends from the Lens: thanks, never a view on the coin. */
  card: string
  /** The amount she asks for. Practice money: "this money is not real". Real money: she sends it back (docs/CLAIMS.md). */
  request: (ask: AskLine) => string
  thanks: string
  notYet: string
  notToMe: string
  refunded: string
  offScript: string
}

/** Ukrainian writes a decimal comma: 0,1 USDC. */
const ukAmount = (amount: string) => amount.replace('.', ',')

export const SCRIPTS: Readonly<Record<ScriptLanguage, Script>> = {
  en: {
    hello: "Hi, I'm Mia, a Demo bot by LUNKO. This is a conversation with the LUNKO server. My replies are written in advance.",
    asset: "What do you think of this coin? Let's check it first.",
    card: "Thanks for this coin's card. Let's look at the signals together.",
    request: (ask) =>
      ask.kind === 'practice'
        ? `Please send ${ask.amount} ${ask.currency}. This money is not real. I'll reply as soon as the payment arrives.`
        : `Please send ${ask.amount} ${ask.currency}. It is real money, and I'll send it back to your wallet. I'll reply as soon as the payment arrives.`,
    thanks: 'Payment received. Thank you!',
    notYet: "I can't see the money yet. The network may be busy.",
    notToMe: 'This payment was not addressed to me.',
    refunded: 'The money is back in your wallet.',
    offScript: 'Sorry, I can only answer from my script.',
  },
  uk: {
    hello: 'Привіт, я Mia, Демо-бот LUNKO. Це розмова з сервером LUNKO. Мої відповіді написані заздалегідь.',
    asset: 'Що думаєш про цю монету? Давай спершу її перевіримо.',
    card: 'Дякую за картку цієї монети. Давай разом подивимося на сигнали.',
    request: (ask) =>
      ask.kind === 'practice'
        ? `Надішли, будь ласка, ${ukAmount(ask.amount)} ${ask.currency}. Це не справжні гроші. Щойно платіж надійде, я відповім.`
        : `Надішли, будь ласка, ${ukAmount(ask.amount)} ${ask.currency}. Гроші справжні, і я поверну їх у твій гаманець. Щойно платіж надійде, я відповім.`,
    thanks: 'Платіж надійшов. Дякую!',
    notYet: 'Поки не бачу грошей. Можливо, мережа перевантажена.',
    notToMe: 'Цей платіж надіслано не мені.',
    refunded: 'Гроші повернулися у твій гаманець.',
    offScript: 'Вибач, я відповідаю лише за сценарієм.',
  },
}

const LANGUAGES = Object.keys(SCRIPTS) as ScriptLanguage[]

/**
 * The language Mia writes in for a person who reads `reader` (a language code such as uk or en):
 * never the reader's own. Null when the reader's language is not known.
 */
export function writesFor(reader: string | null): ScriptLanguage | null {
  if (!reader) return null
  return reader === 'en' ? 'uk' : 'en'
}

/** The language whose greeting `text` is; null for any other text. */
export function helloLanguage(text: string): ScriptLanguage | null {
  return LANGUAGES.find((language) => SCRIPTS[language].hello === text) ?? null
}
