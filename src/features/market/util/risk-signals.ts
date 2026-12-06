import type { TokenCardData } from '@/features/market/data-access/token-card'

// The risk engine of a Living Card: fixed rules over liquidity, holder concentration, issuer
// rights, GT Score, honeypot checks and trading activity (A-11). It gives signals, never a
// verdict, and never calls a token safe. Missing data is shown as "No data", never as zero.

export type SignalLevel = 'ok' | 'caution' | 'danger' | 'unknown'
export type CardState = 'calm' | 'caution' | 'danger'

export interface RiskSignal {
  id: 'liquidity' | 'concentration' | 'mint' | 'freeze' | 'score' | 'honeypot' | 'activity'
  label: string
  value: string
  level: SignalLevel
  note: string
}

const NO_DATA = 'No data'

export function formatUsd(value: number | null): string {
  if (value === null) return NO_DATA
  if (value >= 1_000_000_000) return `$${(value / 1_000_000_000).toFixed(2)}B`
  if (value >= 1_000_000) return `$${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `$${(value / 1_000).toFixed(1)}K`
  if (value >= 1) return `$${value.toFixed(2)}`
  // Long-tail prices: keep four significant digits.
  return `$${value.toPrecision(4)}`
}

export function formatPercent(value: number | null): string {
  return value === null ? NO_DATA : `${value.toFixed(1)}%`
}

function byThreshold(value: number | null, danger: (v: number) => boolean, caution: (v: number) => boolean) {
  if (value === null) return 'unknown'
  if (danger(value)) return 'danger'
  if (caution(value)) return 'caution'
  return 'ok'
}

export function riskSignals(card: TokenCardData): RiskSignal[] {
  const liquidity = byThreshold(
    card.liquidityUsd,
    (v) => v < 50_000,
    (v) => v < 250_000,
  )
  const concentration = byThreshold(
    card.holders.top10,
    (v) => v > 50,
    (v) => v > 30,
  )
  const score = byThreshold(
    card.gtScore,
    (v) => v < 40,
    (v) => v < 60,
  )
  const activity = byThreshold(
    card.volume24hUsd,
    () => false,
    (v) => v < 10_000,
  )
  return [
    {
      id: 'liquidity',
      label: 'Liquidity',
      level: liquidity,
      note:
        liquidity === 'ok'
          ? 'Enough liquidity in pools to buy and sell'
          : liquidity === 'unknown'
            ? 'The provider has no liquidity data'
            : 'Thin liquidity: a single trade can move the price a lot',
      value: formatUsd(card.liquidityUsd),
    },
    {
      id: 'concentration',
      label: 'Top 10 holders',
      level: concentration,
      note:
        concentration === 'ok'
          ? 'Holdings are spread widely'
          : concentration === 'unknown'
            ? 'The provider has no holder data'
            : 'A few wallets hold a large share and can move the price',
      value: formatPercent(card.holders.top10),
    },
    {
      id: 'mint',
      label: 'Minting',
      level: card.mintAuthority === null ? 'unknown' : card.mintAuthority === 'active' ? 'caution' : 'ok',
      note:
        card.mintAuthority === 'active'
          ? 'The issuer can still create new tokens'
          : card.mintAuthority === 'renounced'
            ? 'No one can create new tokens'
            : 'The provider has no data on minting rights',
      value: card.mintAuthority === null ? NO_DATA : card.mintAuthority === 'active' ? 'Possible' : 'Renounced',
    },
    {
      id: 'freeze',
      label: 'Freezing',
      level: card.freezeAuthority === null ? 'unknown' : card.freezeAuthority === 'active' ? 'danger' : 'ok',
      note:
        card.freezeAuthority === 'active'
          ? "The issuer can freeze holders' tokens"
          : card.freezeAuthority === 'renounced'
            ? "No one can freeze holders' tokens"
            : 'The provider has no data on freezing rights',
      value: card.freezeAuthority === null ? NO_DATA : card.freezeAuthority === 'active' ? 'Possible' : 'Renounced',
    },
    {
      id: 'score',
      label: 'GT Score',
      level: score,
      note:
        score === 'unknown'
          ? 'The provider has no score for this token'
          : 'GeckoTerminal score from pools, trading, age, info and holders',
      value: card.gtScore === null ? NO_DATA : `${Math.round(card.gtScore)} / 100`,
    },
    {
      id: 'honeypot',
      label: 'Honeypot check',
      level: card.honeypot === null ? 'unknown' : card.honeypot === 'yes' ? 'danger' : 'ok',
      note:
        card.honeypot === 'yes'
          ? 'Selling may be blocked'
          : card.honeypot === 'no'
            ? 'No sign that selling is blocked'
            : 'The provider has no honeypot result',
      value: card.honeypot === null ? NO_DATA : card.honeypot === 'yes' ? 'Flagged' : 'Not flagged',
    },
    {
      id: 'activity',
      label: '24h volume',
      level: activity,
      note: activity === 'caution' ? 'Little trading in the last 24 hours' : 'Trading in the last 24 hours',
      value: formatUsd(card.volume24hUsd),
    },
  ]
}

export function cardState(signals: RiskSignal[]): CardState {
  if (signals.some((signal) => signal.level === 'danger')) return 'danger'
  if (signals.some((signal) => signal.level === 'caution')) return 'caution'
  return 'calm'
}

export const CARD_STATE_TEXT: Record<CardState, string> = {
  calm: 'No strong risk signals',
  caution: 'Some signals need attention',
  danger: 'Strong risk signals',
}

/** Two sentences for the reader, built from the same facts as the signals (templates, no AI). */
export function explainCard(card: TokenCardData, signals: RiskSignal[]): [string, string] {
  const name =
    card.symbol && card.symbol.toLowerCase() !== card.name.toLowerCase() ? `${card.name} (${card.symbol})` : card.name
  const pools =
    card.pools.length === 0
      ? ''
      : card.pools.length === 1
        ? ' in its largest pool'
        : ` in its ${card.pools.length} largest pools`
  const holders = card.holders.count === null ? 'an unknown number of' : card.holders.count.toLocaleString('en-US')
  const first = `${name} has ${formatUsd(card.liquidityUsd)} of liquidity${pools} and ${holders} holders.`
  const worst =
    signals.find((signal) => signal.level === 'danger') ?? signals.find((signal) => signal.level === 'caution')
  const second = worst
    ? `${worst.note}: ${worst.label.toLowerCase()} ${worst.value}.`
    : 'None of the checks below shows a strong risk signal.'
  return [first, second]
}
