import type { CardState } from '@/features/market/util/risk-signals'

/** The bought token's risk as the swap screen holds it: no card yet, being read, unreadable or its card state. */
export type SwapRiskView = 'none' | 'checking' | 'unknown' | CardState

/**
 * The risk line the swap screen shows: only what asks for a look on the way to buying. A danger and a check
 * that did not happen stay (both need the person's tick), and so does a caution about a token LUNKO knows
 * nothing about. A calm card says nothing here. SOL, a regulated stablecoin and a tokenized stock carry
 * structural signals by design (an issuer's freeze right, holdings kept by custodians), so their caution
 * stays on their card, one tap away, and never on every buy.
 */
export function swapRiskLine(risk: SwapRiskView, known: boolean): SwapRiskView {
  if (risk === 'calm') return 'none'
  if (risk === 'caution' && known) return 'none'
  return risk
}
