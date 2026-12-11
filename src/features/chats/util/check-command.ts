import { readLensInput } from '@/features/lens/util/lens-input'
import type { MarketKind } from '@/features/market/data-access/market-screen'

// Local on-device command recognition for "Lunko, check …" in the chat composer (T-223, C-143).
// Runs strictly on the phone: normal chat drafts never match and never trigger any network call.
// Only when a check command is explicitly typed does the extracted ticker, name or Solana mint
// query Lunko Edge; the outgoing XMTP message carries ONLY `lunko://asset/solana/<mint>` (T-034).

export const CHECK_EXAMPLES = ['SKR', 'NVDAx', 'SOL'] as const

export interface ParsedCheckCommand {
  /** Cleaned search query (ticker, token name, or mint), empty while typing the command prefix. */
  query: string
  /** Validated Solana mint address when the person pasted an address or token link directly. */
  mint: string | null
}

export interface CheckPreset {
  mint: string
  symbol: string
  name: string
  kind: MarketKind
  image: string
  aliases: readonly string[]
}

/** Instant first-class Solana Seeker & one-tap stock presets (always verified by exact mint & official CoinGecko logo). */
export const CHECK_PRESETS: readonly CheckPreset[] = [
  {
    aliases: ['skr', 'seeker'],
    image: 'https://coin-images.coingecko.com/coins/images/70974/large/seeker-logo.jpg?1764922774',
    kind: 'coin',
    mint: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3',
    name: 'Seeker',
    symbol: 'SKR',
  },
  {
    aliases: ['nvdax', 'nvda', 'nvidia', 'nvidia xstock'],
    image:
      'https://coin-images.coingecko.com/coins/images/55633/large/Ticker_NVDA__Company_Name_NVIDIA_Corp__size_200x200_2x.png?1746862704',
    kind: 'stock',
    mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
    name: 'NVIDIA xStock',
    symbol: 'NVDAx',
  },
  {
    aliases: ['sol', 'solana', 'wsol'],
    image: 'https://coin-images.coingecko.com/coins/images/21629/large/solana.jpg?1696520989',
    kind: 'coin',
    mint: 'So11111111111111111111111111111111111111112',
    name: 'Solana',
    symbol: 'SOL',
  },
  {
    aliases: ['usdc', 'usd coin'],
    image: 'https://coin-images.coingecko.com/coins/images/6319/large/USDC.png?1769615602',
    kind: 'coin',
    mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
    name: 'USDC',
    symbol: 'USDC',
  },
  {
    aliases: ['usdt', 'tether'],
    image: 'https://coin-images.coingecko.com/coins/images/325/large/Tether.png?1696501661',
    kind: 'coin',
    mint: 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB',
    name: 'USDT',
    symbol: 'USDT',
  },
]

// Explicit check verbs across LUNKO's 14 interface languages so `Lunko, <verb> …` never fires on
// ordinary sentences mentioning Lunko ("Lunko looks great today").
const CHECK_VERBS = [
  'check',
  'перевір',
  'глянь',
  'prüfe',
  'prüf',
  'pruefe',
  'checke',
  'revisa',
  'comprueba',
  'mira',
  'kontrolli',
  'vaata',
  'vérifie',
  'verifie',
  'regarde',
  'cek',
  'periksa',
  'patikrink',
  'pārbaudi',
  'parbaudi',
  'sprawdź',
  'sprawdz',
  'verifica',
  'confere',
  'checa',
  'проверь',
  'kontrol\\s+et',
  'kontrol',
  'bak',
  'kiểm\\s+tra',
  'kiem\\s+tra',
].join('|')

const AT_LUNKO_PREFIX = /^\s*@lunko(?:\b|(?=\s|$))[\s,:;-]*(.*)$/isu
const NAMED_CHECK_PREFIX = new RegExp(
  `^\\s*(?:lunko|лунко)\\s*[,:;-]?\\s+(?:${CHECK_VERBS})(?:\\b|(?=\\s|$))[\\s,:;-]*(.*)$`,
  'isu',
)
const LEADING_VERB_AFTER_AT = new RegExp(`^(?:${CHECK_VERBS})(?:\\b|(?=\\s|$))[\\s,:;-]*(.*)$`, 'isu')

function cleanQuery(raw: string): ParsedCheckCommand {
  const singleLine = raw.replace(/\s+/g, ' ').trim()
  if (!singleLine) return { mint: null, query: '' }

  // Check whether the user pasted a Solana mint address or a known token URL (Jupiter, Solscan, etc.).
  const lens = readLensInput(singleLine)
  if (lens.kind === 'addresses' && lens.addresses[0]) {
    const mint = lens.addresses[0]
    return { mint, query: mint }
  }

  // Strip a leading `$` cashtag (`$SKR` -> `SKR`, `$NVDAx` -> `NVDAx`) and surrounding quotes/punctuation.
  const stripped = singleLine
    .replace(/^['"«»„“”]+|['"«»„“”?!.,;]+$/g, '')
    .replace(/^\$(?=[A-Za-z])/, '')
    .trim()
    .slice(0, 64)

  return { mint: null, query: stripped }
}

/**
 * Recognises `Lunko, check …`, `Lunko, перевір …`, `@lunko …` and localized equivalents on device.
 * Returns `null` for normal chat messages.
 */
export function parseCheckCommand(draft: string): ParsedCheckCommand | null {
  if (!draft || draft.length > 400) return null

  const named = NAMED_CHECK_PREFIX.exec(draft)
  if (named) {
    return cleanQuery(named[1] ?? '')
  }

  const at = AT_LUNKO_PREFIX.exec(draft)
  if (at) {
    const rest = (at[1] ?? '').trim()
    if (!rest) return { mint: null, query: '' }
    const afterVerb = LEADING_VERB_AFTER_AT.exec(rest)
    return cleanQuery(afterVerb ? (afterVerb[1] ?? '') : rest)
  }

  return null
}

/** Matches built-in presets (`SKR`, `NVDAx`, `SOL`, `USDC`, `USDT`); returns top 3 when query is empty. */
export function presetMatches(query: string): CheckPreset[] {
  const q = query.trim().toLowerCase().replace(/^\$/, '')
  if (!q) return CHECK_PRESETS.slice(0, 3)
  return CHECK_PRESETS.filter(
    (preset) =>
      preset.mint === query.trim() ||
      preset.symbol.toLowerCase().startsWith(q) ||
      preset.name.toLowerCase().includes(q) ||
      preset.aliases.some((alias) => alias.startsWith(q)),
  )
}
