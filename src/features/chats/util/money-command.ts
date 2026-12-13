import { CHECK_PRESETS, type CheckPreset } from '@/features/chats/util/check-command'
import { readLensInput } from '@/features/lens/util/lens-input'
import type { MarketKind } from '@/features/market/data-access/market-screen'
import { STOCK_SYMBOL_BY_MINT } from '@/features/spaces/util/channel-pay'
import { cleanAmountInput, readWrittenAmount, toUnits } from '@/features/swap/util/swap-amount'
import type { UiLanguage } from '@/i18n/language'

// Local on-device recognition of money commands in the chat composer:
// - Runs strictly on this phone over the person's own composer draft; incoming peer messages never call this.
// - Never executes a transaction: tapping the above-keyboard chip only opens the pre-filled Buy / Sell / Send
//   review card with price & fees, where the person signs in their wallet.
// - Pressing the composer's Send button still sends the typed words as ordinary encrypted chat text.
// - The amount reads the way the interface language and the verb's language write numbers ("send 1,500 USDC"
//   is 1500 in English, "надішли 1,500 USDC" is 1.5 in Ukrainian); one that reads two ways, in one of them or
//   between them, is not filled in, and the card asks for it instead.

export type MoneyCommandKind = 'buy' | 'sell' | 'send'

export interface MoneyCommandPreset {
  readonly mint: string
  readonly symbol: string
  readonly name: string
  readonly kind: MarketKind
  readonly image: string | null
  readonly aliases: readonly string[]
}

export interface ParsedMoneyCommand {
  readonly kind: MoneyCommandKind
  /**
   * Canonical dot-decimal positive amount (e.g. `"0.1"`, `"5"`), or `null` for `<buy|sell> <asset>` without an
   * amount and for an amount that reads two ways in the person's language.
   */
  readonly amount: string | null
  /**
   * An amount was written but reads two ways: in the interface language ("1.500" in Ukrainian), or between it
   * and the verb's language ("надішли 1,500" in an English interface). The card asks for it.
   */
  readonly amountUnclear: boolean
  /** Clean token query (symbol, alias, or base58 mint). */
  readonly assetQuery: string
  /** Validated base58 Solana mint when pasted directly or matched to a built-in preset / tokenized stock. */
  readonly mint: string | null
  /** Matched built-in preset or tokenized stock metadata when known locally. */
  readonly preset: MoneyCommandPreset | null
  /** Optional `@handle` (without `@`, lowercased) for `send` commands (`надішли 5 USDC @ім'я`). */
  readonly recipientHandle: string | null
}

const STOCK_PRESETS: readonly MoneyCommandPreset[] = Object.entries(STOCK_SYMBOL_BY_MINT)
  .filter(([mint]) => !CHECK_PRESETS.some((preset) => preset.mint === mint))
  .map(([mint, symbol]) => {
    const baseTicker = symbol.toLowerCase().replace(/x$/, '')
    return Object.freeze({
      aliases: Object.freeze([symbol.toLowerCase(), baseTicker]),
      image: null,
      kind: 'stock' as const,
      mint,
      name: symbol,
      symbol,
    })
  })

const BUILTIN_PRESETS: readonly MoneyCommandPreset[] = [
  ...CHECK_PRESETS.map((preset: CheckPreset) =>
    Object.freeze({
      aliases: preset.aliases,
      image: preset.image,
      kind: preset.kind,
      mint: preset.mint,
      name: preset.name,
      symbol: preset.symbol,
    }),
  ),
  ...STOCK_PRESETS,
]

// Well-known Solana tickers allowed in lowercase when accompanied by a numeric amount (`buy 10 jup`),
// while ordinary lowercase words (`buy 2 tickets`, `send 3 photos`, `купи 2 хлібини`) never match.
const KNOWN_LOWERCASE_TICKERS = new Set<string>([
  ...BUILTIN_PRESETS.flatMap((preset) => [preset.symbol.toLowerCase(), ...preset.aliases]),
  'bonk',
  'btc',
  'cbbtc',
  'drift',
  'eth',
  'hnt',
  'jto',
  'jup',
  'jupusd',
  'kmno',
  'msol',
  'orca',
  'pengu',
  'pyth',
  'pyusd',
  'ray',
  'render',
  'trump',
  'wbtc',
  'weth',
  'wif',
])

/** Verbs of one kind in each of LUNKO's 14 UI languages; a verb two languages share stands under both. */
type VerbsByLanguage = Readonly<Record<UiLanguage, readonly string[]>>

// Explicit buy / sell / send verbs, each under its language: a command's amount reads the way its
// verb's language writes numbers as well as the way the interface language does.
const BUY_BY_LANGUAGE: VerbsByLanguage = {
  de: ['kaufe', 'kauf', 'kaufen'],
  en: ['buy'],
  es: ['compra', 'comprar', 'compre'],
  et: ['osta'],
  fr: ['achète', 'achete', 'acheter'],
  id: ['beli'],
  lt: ['pirk', 'pirkti', 'nupirk'],
  lv: ['pērc', 'perc', 'pirkt', 'nopērc', 'noperc'],
  pl: ['kup', 'kupić', 'kupic'],
  pt: ['compra', 'comprar', 'compre'],
  ru: ['купи', 'купить'],
  tr: ['satın\\s+al', 'satin\\s+al', 'al'],
  uk: ['купи', 'купити', 'придбай', 'придбати'],
  vi: ['mua'],
}

const SELL_BY_LANGUAGE: VerbsByLanguage = {
  de: ['verkaufe', 'verkauf', 'verkaufen'],
  en: ['sell'],
  es: ['vende', 'vender', 'venda'],
  et: ['müü', 'muu', 'müüa'],
  fr: ['vends', 'vendre'],
  id: ['jual'],
  lt: ['parduok', 'parduoti'],
  lv: ['pārdod', 'pardod', 'pārdot', 'pardot'],
  pl: ['sprzedaj', 'sprzedać', 'sprzedac'],
  pt: ['vende', 'vender', 'venda'],
  ru: ['продай', 'продать'],
  tr: ['sat'],
  uk: ['продай', 'продати'],
  vi: ['bán', 'ban'],
}

const SEND_BY_LANGUAGE: VerbsByLanguage = {
  de: ['sende', 'senden', 'schick', 'schicke', 'schicken', 'überweise', 'ueberweise'],
  en: ['send', 'pay', 'transfer'],
  es: ['envía', 'envia', 'enviar', 'envie', 'manda', 'mandar'],
  et: ['saada', 'kanna'],
  fr: ['envoie', 'envoyer'],
  id: ['kirim', 'kirimkan'],
  lt: ['išsiųsk', 'issiusk', 'siųsk', 'siusk', 'pervesk', 'pervesti'],
  lv: ['nosūti', 'nosuti', 'sūti', 'suti', 'pārskaiti', 'parskaiti'],
  pl: ['wyślij', 'wyslij', 'wysłać', 'prześlij', 'przeslij', 'przelej'],
  pt: ['envia', 'enviar', 'envie', 'manda', 'mandar'],
  ru: ['скинь', 'отправь', 'отправить', 'переведи', 'перевести', 'пришли'],
  tr: ['gönder', 'gonder', 'yolla'],
  uk: ['надішли', 'надіслати', 'відправ', 'відправити', 'перекажи', 'переказати', 'скинь'],
  vi: ['gửi', 'gui', 'chuyển', 'chuyen'],
}

/** Every verb of `verbs` as one regex alternation. */
function verbAlternation(verbs: VerbsByLanguage): string {
  return [...new Set(Object.values(verbs).flat())].join('|')
}

const BUY_VERBS = verbAlternation(BUY_BY_LANGUAGE)
const SELL_VERBS = verbAlternation(SELL_BY_LANGUAGE)
const SEND_VERBS = verbAlternation(SEND_BY_LANGUAGE)

type VerbStart = readonly [UiLanguage, RegExp]

/** For each language, a test of whether a command starts with one of its verbs of these kinds. */
function verbStarts(...kinds: readonly VerbsByLanguage[]): readonly VerbStart[] {
  return (Object.keys(BUY_BY_LANGUAGE) as UiLanguage[]).map((code): VerbStart => [
    code,
    new RegExp(`^(?:${kinds.flatMap((verbs) => verbs[code]).join('|')})\\s`, 'iu'),
  ])
}

const TRADE_VERB_STARTS = verbStarts(BUY_BY_LANGUAGE, SELL_BY_LANGUAGE)
const SEND_VERB_STARTS = verbStarts(SEND_BY_LANGUAGE)

/** The languages whose verb begins the command: «купи» names Ukrainian and Russian, «send» English. */
function verbLanguages(line: string, starts: readonly VerbStart[]): UiLanguage[] {
  return starts.filter(([, start]) => start.test(line)).map(([code]) => code)
}

const TO_PREPOSITIONS = '(?:to|for|для|до|к|do|dla|į|i|uz|an|à|a|para|ke|kepada|cho)'

const OPTIONAL_LUNKO_LEAD = /^(?:@lunko|(?:lunko|лунко)\s*[,:;-]?)\s+/iu
const TRAILING_PUNCT = /[.!?]+$/u

// Plain ("1500", "0,1") or with thousands groups ("1,500", "1.500.000", "1,500.25"); the reader decides.
const AMOUNT_TOKEN = '(\\d{1,3}(?:[.,]\\d{3})+(?:[.,]\\d{1,9})?|\\d{1,12}(?:[.,]\\d{1,9})?)'
const ASSET_TOKEN = '(\\$?[A-Za-z0-9]{2,48})'
// Handle allows optional Turkish dative suffix (`@ali'ye`, `@olena'ya`) while capturing only the handle.
const HANDLE_TOKEN = "@([A-Za-z0-9_]{3,20})(?:['’][A-Za-zçğıöşüÇĞİÖŞÜ]{1,4})?"

const TRADE_AMOUNT_FIRST = new RegExp(`^(${BUY_VERBS}|${SELL_VERBS})\\s+${AMOUNT_TOKEN}\\s+${ASSET_TOKEN}$`, 'iu')
const TRADE_ASSET_FIRST = new RegExp(`^(${BUY_VERBS}|${SELL_VERBS})\\s+${ASSET_TOKEN}(?:\\s+${AMOUNT_TOKEN})?$`, 'iu')
const TURKISH_SOV_TRADE = new RegExp(
  `^(?:${AMOUNT_TOKEN}\\s+)?${ASSET_TOKEN}\\s+(satın\\s+al|satin\\s+al|al|sat)$`,
  'iu',
)

const SEND_AMOUNT_FIRST = new RegExp(
  `^(?:${SEND_VERBS})\\s+${AMOUNT_TOKEN}\\s+${ASSET_TOKEN}(?:\\s+(?:${TO_PREPOSITIONS}\\s+)?${HANDLE_TOKEN})?$`,
  'iu',
)
const SEND_HANDLE_FIRST = new RegExp(
  `^(?:${SEND_VERBS})\\s+(?:${TO_PREPOSITIONS}\\s+)?${HANDLE_TOKEN}\\s+${AMOUNT_TOKEN}\\s+${ASSET_TOKEN}$`,
  'iu',
)
const TURKISH_SOV_SEND_A = new RegExp(
  `^(?:${HANDLE_TOKEN}\\s+)?${AMOUNT_TOKEN}\\s+${ASSET_TOKEN}(?:\\s+${HANDLE_TOKEN})?\\s+(?:gönder|gonder|yolla)$`,
  'iu',
)

const BUY_VERB_EXACT = new RegExp(`^(?:${BUY_VERBS})$`, 'iu')

/** The written amount as a canonical dot-decimal positive number ("1500", "0.1"), read in one language. */
function canonicalAmount(raw: string, lang: UiLanguage): string | 'unclear' | null {
  const read = readWrittenAmount(raw, lang, 9)
  if (read === null || read === 'unclear') return read
  const cleanWhole = read.whole.replace(/^0+(?=\d)/, '') || '0'
  const cleanFraction = read.fraction.replace(/0+$/, '')
  if (cleanWhole === '0' && cleanFraction === '') return null
  return cleanFraction ? `${cleanWhole}.${cleanFraction}` : cleanWhole
}

/**
 * The written amount read in each language the command may be written in — the interface language and
 * the verb's: the canonical number when they all read it the same, `'unclear'` when it reads two ways
 * ("1,500" after «надішли» in an English interface), null when it is no positive amount.
 */
function normalizePositiveAmount(raw: string | undefined, languages: readonly UiLanguage[]): string | 'unclear' | null {
  if (!raw) return null
  const readings = new Set([...new Set(languages)].map((code) => canonicalAmount(raw, code)))
  if (readings.size !== 1 || readings.has('unclear')) return 'unclear'
  return [...readings][0] ?? null
}

/** The amount fields of a parsed command: a written amount, or none because it reads two ways. */
function amountFields(amount: string | 'unclear' | null): { amount: string | null; amountUnclear: boolean } {
  return amount === 'unclear' ? { amount: null, amountUnclear: true } : { amount, amountUnclear: false }
}

export function findMoneyPreset(rawAsset: string): MoneyCommandPreset | null {
  const clean = rawAsset.trim().replace(/^\$/, '')
  if (!clean) return null
  const lower = clean.toLowerCase()
  return (
    BUILTIN_PRESETS.find(
      (preset) =>
        preset.mint === clean ||
        preset.symbol.toLowerCase() === lower ||
        preset.aliases.some((alias) => alias === lower),
    ) ?? null
  )
}

function resolveAssetToken(
  rawAsset: string,
  hasAmount: boolean,
): { assetQuery: string; mint: string | null; preset: MoneyCommandPreset | null } | null {
  const trimmed = rawAsset.trim()
  if (!trimmed) return null
  const hadCashtag = trimmed.startsWith('$')
  const bare = trimmed.replace(/^\$/, '')
  if (!bare) return null

  const preset = findMoneyPreset(bare)
  if (preset) {
    return { assetQuery: preset.symbol, mint: preset.mint, preset }
  }

  // Direct Solana base58 mint address (`32..44` chars validated by `@solana/kit` via `readLensInput`).
  if (bare.length >= 32) {
    const lens = readLensInput(bare)
    if (lens.kind === 'addresses' && lens.addresses[0]) {
      return { assetQuery: lens.addresses[0], mint: lens.addresses[0], preset: null }
    }
    return null
  }

  // Without a numeric amount (`buy SOL`, `купи NVDAx`, `buy $WIF`), accept only known presets or explicit `$cashtag`.
  if (!hasAmount) {
    if (hadCashtag && /^[A-Za-z][A-Za-z0-9]{1,9}$/.test(bare)) {
      return { assetQuery: bare.toUpperCase(), mint: null, preset: null }
    }
    return null
  }

  // With a positive numeric amount:
  // - Accept `$cashtag` (`buy 10 $wif`),
  // - Accept known lowercase Solana ecosystem tickers (`buy 10 jup`),
  // - Accept explicit uppercase tickers (`buy 10 RENDER`) or xStock style (`buy 1 COINx`),
  // while rejecting ordinary lowercase nouns (`buy 2 tickets`, `send 3 photos`, `compra 2 entradas`).
  if (hadCashtag && /^[A-Za-z][A-Za-z0-9]{1,9}$/.test(bare)) {
    return { assetQuery: bare.toUpperCase(), mint: null, preset: null }
  }
  if (KNOWN_LOWERCASE_TICKERS.has(bare.toLowerCase())) {
    return { assetQuery: bare.toUpperCase(), mint: null, preset: null }
  }
  if (/^[A-Z][A-Z0-9]{1,9}$/.test(bare) || /^[A-Z]{2,6}x$/.test(bare)) {
    return { assetQuery: bare, mint: null, preset: null }
  }

  return null
}

/**
 * The amount a command fills in for a currency with `decimals` places. None when it reads two ways or
 * carries more places than the currency has ("send 1.1234567 USDC"): then `unclear`, and the card asks
 * the person for it.
 */
export function commandAmountFor(
  command: ParsedMoneyCommand,
  decimals: number,
): { readonly amount: string | null; readonly unclear: boolean } {
  if (command.amountUnclear) return { amount: null, unclear: true }
  if (command.amount === null) return { amount: null, unclear: false }
  if (toUnits(command.amount, decimals) === null) return { amount: null, unclear: true }
  return { amount: command.amount, unclear: false }
}

/** Formats a canonical amount (`"0.1"`) using the active UI language's decimal mark (`"0,1"` in `uk`, `"0.1"` in `en`). */
export function formatCommandAmount(amount: string, lang: UiLanguage): string {
  return cleanAmountInput(amount, 9, lang)
}

/**
 * Pure on-device recognizer for money commands typed in the chat composer across all 14 UI languages.
 * The amount reads in the interface language `lang` and in the language of the command's verb; when
 * they read it differently it is unclear. Returns `null` for ordinary chat prose.
 */
export function parseMoneyCommand(draft: string, lang: UiLanguage): ParsedMoneyCommand | null {
  if (!draft || draft.length > 140 || draft.includes('\n')) return null

  const singleLine = draft
    .replace(/\s+/g, ' ')
    .trim()
    .replace(OPTIONAL_LUNKO_LEAD, '')
    .replace(TRAILING_PUNCT, '')
    .trim()

  if (!singleLine) return null
  const sendLanguages = (): UiLanguage[] => [lang, ...verbLanguages(singleLine, SEND_VERB_STARTS)]
  const tradeLanguages = (): UiLanguage[] => [lang, ...verbLanguages(singleLine, TRADE_VERB_STARTS)]

  // 1. Send commands (`надішли 5 USDC @ім'я`, `send 5 USDC @handle`, `send 0.1 SOL`, `@ali'ye 5 USDC gönder`).
  const sendA = SEND_AMOUNT_FIRST.exec(singleLine)
  if (sendA) {
    const amount = normalizePositiveAmount(sendA[1], sendLanguages())
    const asset = amount ? resolveAssetToken(sendA[2] ?? '', true) : null
    if (amount && asset) {
      return {
        ...amountFields(amount),
        assetQuery: asset.assetQuery,
        kind: 'send',
        mint: asset.mint,
        preset: asset.preset,
        recipientHandle: sendA[3] ? sendA[3].toLowerCase() : null,
      }
    }
  }

  const sendB = SEND_HANDLE_FIRST.exec(singleLine)
  if (sendB) {
    const amount = normalizePositiveAmount(sendB[2], sendLanguages())
    const asset = amount ? resolveAssetToken(sendB[3] ?? '', true) : null
    if (amount && asset && sendB[1]) {
      return {
        ...amountFields(amount),
        assetQuery: asset.assetQuery,
        kind: 'send',
        mint: asset.mint,
        preset: asset.preset,
        recipientHandle: sendB[1].toLowerCase(),
      }
    }
  }

  const sendTr = TURKISH_SOV_SEND_A.exec(singleLine)
  if (sendTr) {
    const handle = sendTr[1] || sendTr[4] || null
    const amount = normalizePositiveAmount(sendTr[2], [lang, 'tr'])
    const asset = amount ? resolveAssetToken(sendTr[3] ?? '', true) : null
    if (amount && asset && !(sendTr[1] && sendTr[4])) {
      return {
        ...amountFields(amount),
        assetQuery: asset.assetQuery,
        kind: 'send',
        mint: asset.mint,
        preset: asset.preset,
        recipientHandle: handle ? handle.toLowerCase() : null,
      }
    }
  }

  // 2. Buy / Sell commands (`купи 0,1 SOL`, `buy 0.1 SOL`, `продай 100 SKR`, `buy NVDAx`, `0,1 SOL al`).
  const tradeA = TRADE_AMOUNT_FIRST.exec(singleLine)
  if (tradeA) {
    const verb = tradeA[1] ?? ''
    const amount = normalizePositiveAmount(tradeA[2], tradeLanguages())
    const asset = amount ? resolveAssetToken(tradeA[3] ?? '', true) : null
    if (amount && asset) {
      return {
        ...amountFields(amount),
        assetQuery: asset.assetQuery,
        kind: BUY_VERB_EXACT.test(verb) ? 'buy' : 'sell',
        mint: asset.mint,
        preset: asset.preset,
        recipientHandle: null,
      }
    }
  }

  const tradeB = TRADE_ASSET_FIRST.exec(singleLine)
  if (tradeB) {
    const verb = tradeB[1] ?? ''
    const rawAmount = tradeB[3]
    const amount = rawAmount !== undefined ? normalizePositiveAmount(rawAmount, tradeLanguages()) : null
    if (rawAmount !== undefined && amount === null) return null
    const asset = resolveAssetToken(tradeB[2] ?? '', amount !== null)
    if (asset) {
      return {
        ...amountFields(amount),
        assetQuery: asset.assetQuery,
        kind: BUY_VERB_EXACT.test(verb) ? 'buy' : 'sell',
        mint: asset.mint,
        preset: asset.preset,
        recipientHandle: null,
      }
    }
  }

  const tradeTr = TURKISH_SOV_TRADE.exec(singleLine)
  if (tradeTr) {
    const rawAmount = tradeTr[1]
    const amount = rawAmount !== undefined ? normalizePositiveAmount(rawAmount, [lang, 'tr']) : null
    if (rawAmount !== undefined && amount === null) return null
    const verb = tradeTr[3] ?? ''
    const asset = resolveAssetToken(tradeTr[2] ?? '', amount !== null)
    if (asset) {
      return {
        ...amountFields(amount),
        assetQuery: asset.assetQuery,
        kind: BUY_VERB_EXACT.test(verb) ? 'buy' : 'sell',
        mint: asset.mint,
        preset: asset.preset,
        recipientHandle: null,
      }
    }
  }

  return null
}
