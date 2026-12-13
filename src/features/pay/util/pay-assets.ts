import type { PayCluster, PayCurrency } from './pay-request'

// The assets a LUNKO payment moves, named by contract address, never by ticker. A request whose currency and mint
// disagree is not a request: "5 USDC" with the mint
// of another token would make the payer send something else.
const MINTS: Record<PayCluster, Partial<Record<PayCurrency, string>>> = {
  devnet: { USDC: '4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU' },
  'mainnet-beta': {
    SKR: 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3',
    USDC: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',
  },
}

/** Decimal places of each currency a LUNKO payment moves. */
export const PAY_DECIMALS: Readonly<Record<PayCurrency, number>> = { SKR: 6, SOL: 9, USDC: 6 }

/** The mint of `currency` on `cluster`; null for SOL, undefined where the currency does not exist. */
export function mintOf(cluster: PayCluster, currency: PayCurrency): string | null | undefined {
  return currency === 'SOL' ? null : MINTS[cluster][currency]
}

/** The currency a transfer moved, from its mint; null when LUNKO does not pay in that token. */
export function currencyOfMint(cluster: PayCluster, mint: string | null): PayCurrency | null {
  if (mint === null) return 'SOL'
  const found = Object.entries(MINTS[cluster]).find(([, value]) => value === mint)
  return found ? (found[0] as PayCurrency) : null
}
