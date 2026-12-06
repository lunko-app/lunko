// Links inside chat texts that the app shows as cards. A message carries only an identifier:
// a Living Card names the asset by its contract address and every reader fetches fresh data
// (A-10); a payment request names the recipient and the amount; a payment notice names the
// transaction. Other messengers show the plain link.

const LAMPORTS_PER_SOL = 1_000_000_000n

export type ChatLink =
  | { kind: 'asset'; network: 'solana'; mint: string }
  | { kind: 'request'; cluster: 'devnet'; recipient: string; amountSol: string; lamports: bigint }
  | { kind: 'paid'; cluster: 'devnet'; signature: string }

/** The link pattern already allows only the base58 alphabet; an address is 32 to 44 of them. */
function isAddress(value: string): boolean {
  return value.length >= 32 && value.length <= 44
}

/** "0.001" -> 1000000n. At most 9 decimals; no exponent, no sign. */
export function solToLamports(text: string): bigint | null {
  const match = /^(\d{1,9})(?:\.(\d{1,9}))?$/.exec(text)
  if (!match) return null
  const whole = BigInt(match[1] ?? '0')
  const fraction = BigInt((match[2] ?? '').padEnd(9, '0'))
  const lamports = whole * LAMPORTS_PER_SOL + fraction
  return lamports > 0n ? lamports : null
}

// Parsed by pattern, not by URL: custom schemes parse differently across JavaScript engines.
const LINK = /^lunko:\/\/(asset|request|paid)\/(solana|solana-devnet)\/([1-9A-HJ-NP-Za-km-z]+)(?:\?([^#\s]*))?$/

function queryOf(text: string | undefined): Map<string, string> {
  const query = new Map<string, string>()
  for (const pair of (text ?? '').split('&')) {
    const [key, value = ''] = pair.split('=')
    if (key) query.set(key, value)
  }
  return query
}

export function parseChatLink(text: string): ChatLink | null {
  const match = LINK.exec(text.trim())
  if (!match) return null
  const [, kind, network, id = '', search] = match

  if (kind === 'asset' && network === 'solana' && isAddress(id) && !search) {
    return { kind: 'asset', mint: id, network: 'solana' }
  }
  if (kind === 'request' && network === 'solana-devnet' && isAddress(id)) {
    const query = queryOf(search)
    const amountSol = query.get('amount') ?? ''
    const lamports = solToLamports(amountSol)
    if (!lamports || (query.get('token') ?? 'SOL') !== 'SOL') return null
    return { amountSol, cluster: 'devnet', kind: 'request', lamports, recipient: id }
  }
  if (kind === 'paid' && network === 'solana-devnet' && id.length >= 64 && id.length <= 90 && !search) {
    return { cluster: 'devnet', kind: 'paid', signature: id }
  }
  return null
}

export function paidLink(signature: string): string {
  return `lunko://paid/solana-devnet/${signature}`
}

export function shortAddress(value: string): string {
  return value.length > 12 ? `${value.slice(0, 4)}…${value.slice(-4)}` : value
}
