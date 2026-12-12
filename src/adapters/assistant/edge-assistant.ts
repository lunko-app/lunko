import type {
  AiMark,
  AssistantPort,
  PublicCardExplanation,
  PublicCardExplanationInput,
} from '@/adapters/assistant/port'
import { MARKET_EDGE_URL } from '@/core/config'
import { objectOf, textOf } from '@/features/market/data-access/market-edge'

// Lunko Edge implementation of `AssistantPort` (POST /ai/explain).
// The Anthropic API key stays exclusively on Lunko Edge; this client sends only `public` CoinGecko
// metrics + deterministic risk signals, enforces a short timeout, logs zero text, and validates
// returned prose before letting it reach the UI.

const DEFAULT_TIMEOUT_MS = 5_000

const FORBIDDEN_PATTERNS: readonly RegExp[] = [
  /\b(?:100%\s*)?safe\b/i,
  /\brisk[-\s]?free\b/i,
  /\bбезпечн(?:ий|о|а|і)\b/iu,
  /\bбезопасн(?:ый|о|ая|ые)\b/iu,
  /\bsans\s+risque\b/i,
  /\brisikofrei\b/i,
  /\b(?:you\s+should|we\s+recommend|i\s+recommend|strong\s+buy|buy\s+now|sell\s+now|must\s+buy|good\s+investment|great\s+buy)\b/i,
  /\b(?:раджу\s+куп|варто\s+куп|рекомендую\s+куп|купуй(?:те)?\s+зараз|продавай(?:те)?\s+зараз)\b/iu,
  /\b(?:советую\s+куп|стоит\s+куп|рекомендую\s+куп|покупай(?:те)?\s+сейчас)\b/iu,
  /[1-9A-HJ-NP-Za-km-z]{32,44}/,
  /\b(?:Anthropic|Claude|Haiku|Sonnet|Opus|OpenAI|GPT)\b/i,
]

/** Ensures returned explanation prose has no technical text, no advice and no safety verdict before rendering. */
export function validateClientExplanation(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const cleaned = raw.replace(/\s+/g, ' ').trim()
  if (cleaned.length < 16 || cleaned.length > 440) return null
  for (const pattern of FORBIDDEN_PATTERNS) {
    if (pattern.test(cleaned)) return null
  }
  return cleaned
}

function parseAiMark(value: unknown): AiMark | null {
  const obj = objectOf(value)
  if (obj.by !== 'lunko') return null
  if (obj.role !== 'wrote' && obj.role !== 'assisted' && obj.role !== 'sent') return null
  return { by: 'lunko', role: obj.role }
}

export function createEdgeAssistant(options?: {
  edgeUrl?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}): AssistantPort {
  const edgeUrl = (options?.edgeUrl ?? MARKET_EDGE_URL).replace(/\/$/, '')
  const fetchImpl = options?.fetchImpl ?? fetch
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS

  return {
    async explainPublicCard(
      input: PublicCardExplanationInput,
      signal?: AbortSignal,
    ): Promise<PublicCardExplanation | null> {
      if (input.dataClass !== 'public') return null
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), timeoutMs)
      const onAbort = () => controller.abort()
      signal?.addEventListener('abort', onAbort, { once: true })

      try {
        const response = await fetchImpl(`${edgeUrl}/ai/explain`, {
          body: JSON.stringify(input),
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
          },
          method: 'POST',
          signal: controller.signal,
        })
        if (!response.ok) return null
        const body = objectOf(await response.json().catch(() => null))
        const source = body.source === 'ai' ? 'ai' : body.source === 'template' ? 'template' : null
        if (!source) return null
        const explanation = validateClientExplanation(body.explanation)
        if (!explanation) return null
        const ai = source === 'ai' ? (parseAiMark(body.ai) ?? { by: 'lunko', role: 'wrote' }) : null
        const asOf = textOf(body.asOf) ?? new Date().toISOString()
        return { ai, asOf, explanation, source }
      } catch {
        return null
      } finally {
        clearTimeout(timer)
        signal?.removeEventListener('abort', onAbort)
      }
    },
  }
}

export const edgeAssistant: AssistantPort = createEdgeAssistant()
