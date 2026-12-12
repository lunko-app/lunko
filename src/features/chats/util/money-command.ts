import { CHECK_PRESETS, type CheckPreset } from '@/features/chats/util/check-command'
import { readLensInput } from '@/features/lens/util/lens-input'
import type { MarketKind } from '@/features/market/data-access/market-screen'
import { STOCK_SYMBOL_BY_MINT } from '@/features/spaces/util/channel-pay'
import { cleanAmountInput, toUnits } from '@/features/swap/util/swap-amount'
import type { UiLanguage } from '@/i18n/language'

// Local on-device recognition of money commands in the chat composer (T-149, DECISIONS P-15 (7), C-65, C-144):
// - Runs strictly on this phone over the person's own composer draft; incoming peer messages never call this.
// - Never executes a transaction: tapping the above-keyboard chip only opens the pre-filled Buy / Sell / Send
//   review card with price & fees, where the person signs in their wallet.
// - Pressing the composer's Send button still sends the typed words as ordinary encrypted chat text.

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
  /** Canonical dot-decimal positive amount (e.g. `"0.1"`, `"5"`), or `null` for `<buy|sell> <asset>` without an amount. */
  readonly amount: string | null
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

// Explicit buy / sell / send verbs across LUNKO's 14 UI languages:
// en, uk, ru, pl, lt, lv, et, de, fr, es, pt, tr, id, vi.
const BUY_VERBS = [
  'buy',
  'купи',
  'купити',
  'придбай',
  'придбати',
  'купить',
  'kup',
  'kupić',
  'kupic',
  'pirk',
  'pirkti',
  'nupirk',
  'pērc',
  'perc',
  'pirkt',
  'nopērc',
  'noperc',
  'osta',
  'kaufe',
  'kauf',
  'kaufen',
  'achète',
  'achete',
  'acheter',
  'compra',
  'comprar',
  'compre',
  'satın\\s+al',
  'satin\\s+al',
  'al',
  'beli',
  'mua',
].join('|')

const SELL_VERBS = [
  'sell',
  'продай',
  'продати',
  'продать',
  'sprzedaj',
  'sprzedać',
  'sprzedac',
  'parduok',
  'parduoti',
  'pārdod',
  'pardod',
  'pārdot',
  'pardot',
  'müü',
  'muu',
  'müüa',
  'verkaufe',
  'verkauf',
  'verkaufen',
  'vends',
  'vendre',
  'vende',
  'vender',
  'venda',
  'sat',
  'jual',
  'bán',
  'ban',
].join('|')

const SEND_VERBS = [
  'send',
  'pay',
  'transfer',
  'надішли',
  'надіслати',
  'відправ',
  'відправити',
  'перекажи',
  'переказати',
  'скинь',
  'отправь',
  'отправить',
  'переведи',
  'перевести',
  'пришли',
  'wyślij',
  'wyslij',
  'wysłać',
  'prześlij',
  'przeslij',
  'przelej',
  'išsiųsk',
  'issiusk',
  'siųsk',
  'siusk',
  'pervesk',
  'pervesti',
  'nosūti',
  'nosuti',
  'sūti',
  'suti',
  'pārskaiti',
  'parskaiti',
  'saada',
  'kanna',
  'sende',
  'senden',
  'schick',
  'schicke',
  'schicken',
  'überweise',
  'ueberweise',
  'envoie',
  'envoyer',
  'envía',
  'envia',
  'enviar',
  'manda',
  'mandar',
  'envie',
  'gönder',
  'gonder',
  'yolla',
  'kirim',
  'kirimkan',
  'gửi',
  'gui',
  'chuyển',
  'chuyen',
].join('|')

const TO_PREPOSITIONS = '(?:to|for|для|до|к|do|dla|į|i|uz|an|à|a|para|ke|kepada|cho)'

const OPTIONAL_LUNKO_LEAD = /^(?:@lunko|(?:lunko|лунко)\s*[,:;-]?)\s+/iu
const TRAILING_PUNCT = /[.!?]+$/u

const AMOUNT_TOKEN = '(\\d{1,12}(?:[.,]\\d{1,9})?)'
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

function normalizePositiveAmount(raw: string | undefined): string | null {
  if (!raw) return null
  const normalized = raw.trim().replace(',', '.')
  const units = toUnits(normalized, 9)
  if (units === null || units <= 0n) return null
  const [whole = '0', fraction = ''] = normalized.split('.')
  const cleanWhole = whole.replace(/^0+(?=\d)/, '') || '0'
  const cleanFraction = fraction.replace(/0+$/, '')
  return cleanFraction ? `${cleanWhole}.${cleanFraction}` : cleanWhole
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

/** Formats a canonical amount (`"0.1"`) using the active UI language's decimal mark (`"0,1"` in `uk`, `"0.1"` in `en`). */
export function formatCommandAmount(amount: string, lang: UiLanguage): string {
  return cleanAmountInput(amount, 9, lang)
}

/**
 * Pure on-device recognizer for money commands typed in the chat composer across all 14 UI languages.
 * Returns `null` for ordinary chat prose.
 */
export function parseMoneyCommand(draft: string): ParsedMoneyCommand | null {
  if (!draft || draft.length > 140 || draft.includes('\n')) return null

  const singleLine = draft
    .replace(/\s+/g, ' ')
    .trim()
    .replace(OPTIONAL_LUNKO_LEAD, '')
    .replace(TRAILING_PUNCT, '')
    .trim()

  if (!singleLine) return null

  // 1. Send commands (`надішли 5 USDC @ім'я`, `send 5 USDC @handle`, `send 0.1 SOL`, `@ali'ye 5 USDC gönder`).
  const sendA = SEND_AMOUNT_FIRST.exec(singleLine)
  if (sendA) {
    const amount = normalizePositiveAmount(sendA[1])
    const asset = amount ? resolveAssetToken(sendA[2] ?? '', true) : null
    if (amount && asset) {
      return {
        amount,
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
    const amount = normalizePositiveAmount(sendB[2])
    const asset = amount ? resolveAssetToken(sendB[3] ?? '', true) : null
    if (amount && asset && sendB[1]) {
      return {
        amount,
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
    const amount = normalizePositiveAmount(sendTr[2])
    const asset = amount ? resolveAssetToken(sendTr[3] ?? '', true) : null
    if (amount && asset && !(sendTr[1] && sendTr[4])) {
      return {
        amount,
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
    const amount = normalizePositiveAmount(tradeA[2])
    const asset = amount ? resolveAssetToken(tradeA[3] ?? '', true) : null
    if (amount && asset) {
      return {
        amount,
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
    const amount = rawAmount !== undefined ? normalizePositiveAmount(rawAmount) : null
    if (rawAmount !== undefined && amount === null) return null
    const asset = resolveAssetToken(tradeB[2] ?? '', amount !== null)
    if (asset) {
      return {
        amount,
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
    const amount = rawAmount !== undefined ? normalizePositiveAmount(rawAmount) : null
    if (rawAmount !== undefined && amount === null) return null
    const verb = tradeTr[3] ?? ''
    const asset = resolveAssetToken(tradeTr[2] ?? '', amount !== null)
    if (asset) {
      return {
        amount,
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
