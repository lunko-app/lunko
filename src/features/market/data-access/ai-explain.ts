import { useQuery } from '@tanstack/react-query'

import { edgeAssistant, validateClientExplanation } from '@/adapters/assistant/edge-assistant'
import type { AiMark, AssistantPort, PublicCardExplanationInput } from '@/adapters/assistant/port'
import type { PoolTradesData } from '@/features/market/data-access/pool-trades'
import type { TokenCardData } from '@/features/market/data-access/token-card'
import { isRegulatedIssuer } from '@/features/market/util/regulated-issuers'
import {
  cardState,
  explainCard,
  holderConcentration,
  liquidityOf,
  tokenAgeMs,
  type RiskSignal,
} from '@/features/market/util/risk-signals'
import type { UiLanguage } from '@/i18n/languages'

export { validateClientExplanation } from '@/adapters/assistant/edge-assistant'

// 2-sentence plain-language token explanation for a Living Card (T-223, C-143, lunko-ai rule 4).
// Renders immediately with the deterministic per-flag template (`explainCard`), then upgrades to
// Lunko Edge `POST /ai/explain` in the reader's own UI language when available.

const DAY_MS = 24 * 3_600_000

export interface CardExplanationState {
  text: string
  source: 'ai' | 'template'
  ai: AiMark | null
}

function ageDaysOf(card: TokenCardData): number | null {
  const ageMs = tokenAgeMs(card)
  if (ageMs === null || !Number.isFinite(ageMs) || ageMs < 0) return null
  return Math.round((ageMs / DAY_MS) * 10) / 10
}

export function buildPublicCardPayload(
  card: TokenCardData,
  signals: RiskSignal[],
  trades: PoolTradesData | null,
  lang: UiLanguage,
): PublicCardExplanationInput {
  const concentration = holderConcentration(card)
  const liquidity = liquidityOf(card)
  const freezeAuthority =
    card.freezeAuthority === 'active' && isRegulatedIssuer(card.mint) ? 'regulated' : card.freezeAuthority

  return {
    card: {
      ageDays: ageDaysOf(card),
      change24hPercent: card.change24hPercent,
      developerSharePercent: card.developerSharePercent,
      freezeAuthority,
      gtScore: card.gtScore !== null ? Math.round(card.gtScore) : null,
      holdersCount: card.holders.count,
      honeypot: card.honeypot,
      liquidityUsd: liquidity.usd,
      mint: card.mint,
      mintAuthority: card.mintAuthority,
      name: card.name,
      ordinaryTop10: concentration.ordinary,
      priceUsd: card.priceUsd,
      signals: signals.map((signal) => ({ id: signal.id, level: signal.level })),
      state: cardState(signals),
      symbol: card.symbol,
      top10Percent: concentration.top10,
      trades: trades
        ? {
            buySharePercent: trades.buySharePercent,
            sellSharePercent: trades.sellSharePercent,
            tradeCount: trades.tradeCount,
          }
        : null,
      volume24hUsd: card.volume24hUsd,
    },
    dataClass: 'public',
    lang,
  }
}

export function deterministicExplanation(card: TokenCardData, signals: RiskSignal[], lang: UiLanguage): string {
  const [first, second] = explainCard(card, signals, lang)
  return `${first} ${second}`.trim()
}

export async function resolveCardExplanation(
  assistant: AssistantPort,
  input: PublicCardExplanationInput,
  card: TokenCardData,
  signals: RiskSignal[],
  signal?: AbortSignal,
): Promise<CardExplanationState> {
  const fallback = (): CardExplanationState => ({
    ai: null,
    source: 'template',
    text: deterministicExplanation(card, signals, input.lang),
  })

  const answered = await assistant.explainPublicCard(input, signal)
  if (!answered) return fallback()
  const valid = validateClientExplanation(answered.explanation)
  if (!valid) return fallback()
  return {
    ai: answered.source === 'ai' ? (answered.ai ?? { by: 'lunko', role: 'wrote' }) : null,
    source: answered.source,
    text: valid,
  }
}

export function useCardExplanation(
  card: TokenCardData,
  signals: RiskSignal[],
  trades: PoolTradesData | null,
  lang: UiLanguage,
  enabled = true,
): CardExplanationState {
  const templateText = deterministicExplanation(card, signals, lang)
  const tradeKey = trades ? `${trades.buySharePercent}:${trades.tradeCount}` : 'none'

  const query = useQuery({
    enabled,
    queryFn: ({ signal }) => {
      const payload = buildPublicCardPayload(card, signals, trades, lang)
      return resolveCardExplanation(edgeAssistant, payload, card, signals, signal)
    },
    queryKey: ['ai-card-explain', card.mint, lang, card.asOf, tradeKey],
    retry: false,
    staleTime: 5 * 60_000,
  })

  return query.data ?? { ai: null, source: 'template', text: templateText }
}
