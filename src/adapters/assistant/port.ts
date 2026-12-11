import type { UiLanguage } from '@/i18n/languages'

// Port of the AI assistant gateway (lunko-ai rules 1–4, DECISIONS A-12, C-143).
// Feature screens depend on this port, never on a model vendor SDK. Only `public` market facts and
// deterministic risk signals cross this port — never encrypted chat messages, handles or keys.

export interface AiMark {
  role: 'wrote' | 'assisted' | 'sent'
  by: 'lunko'
}

export interface PublicTradesSummary {
  tradeCount: number
  buySharePercent: number
  sellSharePercent: number
}

export interface PublicSignalSummary {
  id: string
  level: 'ok' | 'caution' | 'danger' | 'unknown'
}

export interface PublicCardExplanationInput {
  dataClass: 'public'
  lang: UiLanguage
  card: {
    mint: string
    name: string
    symbol: string
    priceUsd: number | null
    change24hPercent: number | null
    liquidityUsd: number | null
    volume24hUsd: number | null
    holdersCount: number | null
    top10Percent: number | null
    ordinaryTop10: boolean
    developerSharePercent: number | null
    gtScore: number | null
    ageDays: number | null
    mintAuthority: 'renounced' | 'active' | null
    freezeAuthority: 'renounced' | 'active' | 'regulated' | null
    honeypot: 'yes' | 'no' | null
    state: 'calm' | 'caution' | 'danger'
    signals: PublicSignalSummary[]
    trades: PublicTradesSummary | null
  }
}

export interface PublicCardExplanation {
  explanation: string
  source: 'ai' | 'template'
  ai: AiMark | null
  asOf: string
}

export interface AssistantPort {
  explainPublicCard(input: PublicCardExplanationInput, signal?: AbortSignal): Promise<PublicCardExplanation | null>
}
