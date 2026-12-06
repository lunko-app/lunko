import { isAddress } from '@solana/kit'

// The Lens (GLOSSARY «Лінза»): whatever arrives — a shared text or link, a pasted text, a scanned
// QR code — is read the same way, on the phone, into a contract address (UX_FLOWS F-04). An asset
// is named by its address, never by its ticker (FINANCE «Жива картка»).

export type LensInput =
  /** Addresses found in the input, most likely first; the chain later tells a token from a wallet. */
  | { kind: 'addresses'; addresses: string[] }
  /** A link to a trading pool: its address is the pool's, not the token's. */
  | { kind: 'pool' }
  /** A ticker such as $BONK: many tokens share one, so the person is asked for the address. */
  | { kind: 'ticker'; symbol: string }
  | { kind: 'nothing' }

const SOL_MINT = 'So11111111111111111111111111111111111111112'
const USDC_MINT = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
/** Sides of a swap link that are the money paid with, not the token looked at. */
const QUOTE_MINTS = new Set([SOL_MINT, USDC_MINT])

const BASE58_RUN = /[1-9A-HJ-NP-Za-km-z]{32,44}/g
const TICKER = /(?:^|\s)\$([A-Za-z][A-Za-z0-9]{1,9})\b/
const LONE_TICKER = /^\$?([A-Z][A-Z0-9]{1,9})$/
/** "CA: …", "contract: …", "mint: …" mark the address a post means. */
const LABELLED = /\b(?:ca|contract(?:\s+address)?|mint|token(?:\s+address)?)\s*[:=-]\s*([1-9A-HJ-NP-Za-km-z]{32,44})/i

function addressesIn(text: string): string[] {
  return [...new Set(text.match(BASE58_RUN) ?? [])].filter((candidate) => isAddress(candidate))
}

function first(values: (string | null | undefined)[]): string | null {
  return values.find((value): value is string => typeof value === 'string' && isAddress(value)) ?? null
}

/** The token a known site's link is about, or 'pool' for a pool page; null when the link says nothing. */
function fromLink(url: URL): string | 'pool' | null {
  const host = url.hostname.replace(/^(www|m)\./, '')
  const parts = url.pathname.split('/').filter(Boolean)
  const query = url.searchParams
  switch (host) {
    case 'solscan.io':
    case 'explorer.solana.com':
    case 'solana.fm':
    case 'orb.helius.dev':
      // /token/<mint>, /account/<address>, /address/<address>
      return first([parts[1]])
    case 'birdeye.so':
      // /token/<mint> or /solana/token/<mint>
      return first([parts[parts.indexOf('token') + 1]])
    case 'pump.fun':
      // /coin/<mint> or /<mint>
      return first([parts[0] === 'coin' ? parts[1] : parts[0]])
    case 'jup.ag': {
      // /tokens/<mint>, /swap/<A>-<B>, ?sell=<A>&buy=<B>
      if (parts[0] === 'tokens') return first([parts[1]])
      const pair = parts[0] === 'swap' && parts[1] ? parts[1].split('-') : []
      const sides = [...pair, query.get('buy'), query.get('sell')].filter((side): side is string => Boolean(side))
      return first(sides.filter((side) => !QUOTE_MINTS.has(side))) ?? first(sides)
    }
    case 'raydium.io': {
      const sides = [query.get('outputMint'), query.get('inputMint')]
      return first(sides.filter((side) => side && !QUOTE_MINTS.has(side))) ?? first(sides)
    }
    case 'phantom.app':
    case 'phantom.com':
      // /tokens/solana/<mint>
      return first([parts[parts.indexOf('solana') + 1]])
    case 'dexscreener.com':
    case 'geckoterminal.com':
      // Their pages are pools; the address in the link is the pool's.
      return parts.length >= 2 ? 'pool' : null
    default:
      return null
  }
}

/**
 * Reads a shared text, a pasted text or a QR payload into what the Lens can open. Only the phone
 * reads it; nothing is sent anywhere until the person sees the result.
 */
export function readLensInput(raw: string): LensInput {
  const text = raw.trim()
  if (!text) return { kind: 'nothing' }

  // Our own asset link and a Solana Pay link (`spl-token` names the token of the payment).
  const asset = /^lunko:\/\/asset\/solana\/([1-9A-HJ-NP-Za-km-z]{32,44})$/.exec(text)
  if (asset?.[1] && isAddress(asset[1])) return { addresses: [asset[1]], kind: 'addresses' }
  if (/^solana:/i.test(text)) {
    const [target = '', search = ''] = text.slice('solana:'.length).split('?')
    const token = new URLSearchParams(search).get('spl-token')
    const found = first([token, decodeURIComponent(target)])
    return found ? { addresses: [found], kind: 'addresses' } : { kind: 'nothing' }
  }

  const ordered: string[] = []
  const add = (value: string | null) => {
    if (value && !ordered.includes(value)) ordered.push(value)
  }
  let sawPool = false
  for (const match of text.match(/https?:\/\/[^\s<>"']+/gi) ?? []) {
    let url: URL
    try {
      url = new URL(match)
    } catch {
      continue
    }
    const found = fromLink(url)
    if (found === 'pool') sawPool = true
    else add(found)
  }
  add(LABELLED.exec(text)?.[1] ?? null)
  // Addresses written in the text itself; links already read above are not searched again.
  for (const candidate of addressesIn(text.replace(/https?:\/\/[^\s<>"']+/gi, ' '))) add(candidate)
  if (ordered.length > 0) return { addresses: ordered.slice(0, 5), kind: 'addresses' }
  if (sawPool) return { kind: 'pool' }

  const ticker = TICKER.exec(text)?.[1] ?? LONE_TICKER.exec(text)?.[1]
  if (ticker) return { kind: 'ticker', symbol: ticker.toUpperCase() }
  return { kind: 'nothing' }
}
