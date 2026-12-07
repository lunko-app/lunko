import type { TokenCardData } from '@/features/market/data-access/token-card'
import { formatAge, formatPercent, formatScore, formatUsd, groupDigits, noData } from '@/features/market/util/format'
import type { UiLanguage } from '@/i18n/language'

// The risk engine of a Living Card (A-11): fixed rules, thresholds of proposal v0.2, over GT
// Score, the largest pool's liquidity, the honeypot check, issuer rights, holder
// concentration, the developer's share and the token's age. It gives signals, never a verdict, and
// never calls a token safe. Missing data is shown as "No data", never as zero, and counts as a
// caution with a "little data" note. The words come in English or Ukrainian; the rules are one.

export type SignalLevel = 'ok' | 'caution' | 'danger'
export type CardState = 'calm' | 'caution' | 'danger'
export type SignalId = 'score' | 'liquidity' | 'honeypot' | 'mint' | 'freeze' | 'concentration' | 'developer' | 'age'

export interface RiskSignal {
  id: SignalId
  label: string
  value: string
  level: SignalLevel
  /** One plain sentence about this signal for this token, without a final full stop. */
  note: string
  /** The provider had no data: the value is "No data" and the level a caution (little data). */
  missing: boolean
}

const DAY = 24 * 3_600_000

/** Thresholds of the risk rules (A-11), proposal v0.2, to be calibrated on a sample of tokens. */
export const RISK_THRESHOLDS = {
  /** GT Score in whole points, as shown: caution 40–69, danger below 40. */
  score: { caution: 70, danger: 40 },
  /** Liquidity of the largest pool, USD: caution below $10K, danger below $1K. */
  largestPoolUsd: { caution: 10_000, danger: 1_000 },
  /** Share of the 10 largest holders, %: caution above 50, danger above 80. */
  top10Percent: { caution: 50, danger: 80 },
  /** The developer's share of the supply, %: caution above 10, danger above 30. */
  developerPercent: { caution: 10, danger: 30 },
  /** Age of the token's oldest pool: caution under 7 days, danger under 24 hours. */
  ageMs: { caution: 7 * DAY, danger: DAY },
} as const

interface RiskCopy {
  labels: Record<SignalId, string>
  littleData: (note: string) => string
  missingNotes: Record<SignalId, string>
  score: (shown: number, level: SignalLevel) => string
  liquidity: (usd: string, level: SignalLevel) => string
  honeypot: { flagged: string; flaggedValue: string; clear: string; clearValue: string }
  mint: { active: string; activeValue: string; closed: string; closedValue: string }
  freeze: { active: string; activeValue: string; closed: string; closedValue: string }
  concentration: (share: string, level: SignalLevel) => string
  developer: (share: string, level: SignalLevel) => string
  age: (age: string, level: SignalLevel) => string
  states: Record<CardState, string>
  and: string
  facts: {
    liquidity: (usd: string, pools: number) => string
    volume: (usd: string) => string
    holders: (count: string) => string
  }
  first: (name: string, facts: string) => string
  littleMarketData: (name: string) => string
  unknown: (labels: string) => string
  none: string
}

const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`
const upper = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

const EN: RiskCopy = {
  age: (age, level) => {
    const trading = `trading for ${lower(age)}`
    return level === 'danger'
      ? `A very new token: ${trading}`
      : level === 'caution'
        ? `A new token: ${trading}`
        : upper(trading)
  },
  and: 'and',
  concentration: (share, level) => {
    const text = `The 10 largest holders have ${share} of the supply`
    return level === 'danger' ? `${text}: most of it` : level === 'caution' ? `${text} and can move the price` : text
  },
  developer: (share, level) => {
    const text = `The developer holds ${share} of the supply`
    return level === 'danger'
      ? `${text}: a very large share`
      : level === 'caution'
        ? `${text} and can move the price`
        : text
  },
  facts: {
    holders: (count) => `${count} holders`,
    liquidity: (usd, pools) =>
      `${usd} of liquidity in ${pools === 1 ? 'its largest pool' : `its ${pools} largest pools`}`,
    volume: (usd) => `${usd} traded in 24 hours`,
  },
  first: (name, facts) => `${name} has ${facts}.`,
  freeze: {
    active: "The issuer can freeze holders' tokens",
    activeValue: 'Possible',
    closed: "No one can freeze holders' tokens",
    closedValue: 'Renounced',
  },
  honeypot: {
    clear: 'The honeypot check found no sign that selling is blocked',
    clearValue: 'Not flagged',
    flagged: 'The honeypot check flags this token: selling may be blocked',
    flaggedValue: 'Flagged',
  },
  labels: {
    age: 'Token age',
    concentration: 'Top 10 holders',
    developer: 'Developer share',
    freeze: 'Freezing',
    honeypot: 'Honeypot check',
    liquidity: 'Largest pool',
    mint: 'Minting',
    score: 'GT Score',
  },
  liquidity: (usd, level) =>
    level === 'danger'
      ? `The largest pool holds only ${usd}: even a small trade can move the price a lot`
      : level === 'caution'
        ? `The largest pool holds ${usd}: one trade can move the price a lot`
        : `The largest pool holds ${usd}`,
  littleData: (note) => `Little data: ${note}`,
  littleMarketData: (name) => `There is little market data on ${name} yet.`,
  mint: {
    active: 'The issuer can still create new tokens',
    activeValue: 'Possible',
    closed: 'No one can create new tokens',
    closedValue: 'Renounced',
  },
  missingNotes: {
    age: 'there are no pool dates for this token',
    concentration: 'there is no holder data yet',
    developer: "no data on the developer's share",
    freeze: "no data on who can freeze holders' tokens",
    honeypot: 'the check for blocked selling has no result',
    liquidity: 'there is no pool data for this token',
    mint: 'no data on who can create new tokens',
    score: 'there is no score for this token yet',
  },
  none: 'None of the checks below shows a notable risk signal.',
  // What GT Score measures is said once, under (i) of the signals (B-09); the sentence keeps the grade.
  score: (shown, level) => {
    const grade = level === 'danger' ? ': low' : level === 'caution' ? ': middling' : ''
    return `GT Score is ${shown} of 100${grade}`
  },
  states: {
    calm: 'No obvious risk signals',
    caution: 'Some signals need attention',
    danger: 'Strong risk signals',
  },
  unknown: (labels) => `Little data on ${labels}, so read the signals with care.`,
}

const UK: RiskCopy = {
  age: (age, level) =>
    level === 'danger'
      ? `Дуже новий токен: торгується ${lower(age)}`
      : level === 'caution'
        ? `Новий токен: торгується ${lower(age)}`
        : `Торгується ${lower(age)}`,
  and: 'і',
  concentration: (share, level) => {
    const text = `10 найбільших власників мають ${share} усіх токенів`
    return level === 'danger' ? `${text}: більшу частину` : level === 'caution' ? `${text} і можуть зрушити ціну` : text
  },
  developer: (share, level) => {
    const text = `Розробник тримає ${share} усіх токенів`
    return level === 'danger'
      ? `${text}: дуже велику частку`
      : level === 'caution'
        ? `${text} і може зрушити ціну`
        : text
  },
  facts: {
    holders: (count) => `${count} власників`,
    liquidity: (usd, pools) => `${usd} ліквідності в ${pools === 1 ? 'найбільшому пулі' : `${pools} найбільших пулах`}`,
    volume: (usd) => `${usd} торгів за добу`,
  },
  first: (name, facts) => `${name}: ${facts}.`,
  freeze: {
    active: 'Емітент може заморозити токени власників',
    activeValue: 'Можливе',
    closed: 'Ніхто не може заморозити токени власників',
    closedValue: 'Закрито',
  },
  honeypot: {
    clear: 'Перевірка не знайшла ознак, що продаж заблоковано',
    clearValue: 'Не позначено',
    flagged: 'Перевірка позначає цей токен як пастку: продаж може бути заблоковано',
    flaggedValue: 'Позначено',
  },
  labels: {
    age: 'Вік токена',
    concentration: 'Топ-10 власників',
    developer: 'Частка розробника',
    freeze: 'Заморожування',
    honeypot: 'Перевірка на пастку',
    liquidity: 'Найбільший пул',
    mint: 'Випуск токенів',
    score: 'GT Score',
  },
  liquidity: (usd, level) =>
    level === 'danger'
      ? `У найбільшому пулі лише ${usd}: навіть мала угода може сильно зрушити ціну`
      : level === 'caution'
        ? `У найбільшому пулі ${usd}: одна угода може сильно зрушити ціну`
        : `У найбільшому пулі ${usd}`,
  littleData: (note) => `Мало даних: ${note}`,
  littleMarketData: (name) => `Про ${name} поки мало ринкових даних.`,
  mint: {
    active: 'Емітент досі може випускати нові токени',
    activeValue: 'Можливий',
    closed: 'Ніхто не може випустити нові токени',
    closedValue: 'Закрито',
  },
  missingNotes: {
    age: 'немає дат створення пулів цього токена',
    concentration: 'ще немає даних про власників',
    developer: 'немає даних про частку розробника',
    freeze: 'немає даних, хто може заморожувати токени власників',
    honeypot: 'перевірка на заблокований продаж не дала результату',
    liquidity: 'немає даних про пули цього токена',
    mint: 'немає даних, хто може випускати нові токени',
    score: 'для цього токена ще немає оцінки',
  },
  none: 'Жодна з перевірок нижче не показує помітного сигналу ризику.',
  score: (shown, level) => {
    const grade = level === 'danger' ? ' (низький)' : level === 'caution' ? ' (середній)' : ''
    return `GT Score — ${shown} зі 100${grade}`
  },
  states: {
    calm: 'Помітних сигналів ризику немає',
    caution: 'Деякі сигнали варто перевірити',
    danger: 'Сильні сигнали ризику',
  },
  unknown: (labels) => `Для частини перевірок мало даних (${labels}), тож читай сигнали уважно.`,
}

const COPY: Record<UiLanguage, RiskCopy> = { en: EN, uk: UK }

/** A percentage as shown (one decimal), so the level always matches the number on screen. */
const shownPercent = (value: number) => Number(value.toFixed(1))

function missing(id: SignalId, lang: UiLanguage): RiskSignal {
  const copy = COPY[lang]
  return {
    id,
    label: copy.labels[id],
    level: 'caution',
    missing: true,
    note: copy.littleData(copy.missingNotes[id]),
    value: noData(lang),
  }
}

function scoreSignal(score: number | null, lang: UiLanguage): RiskSignal {
  if (score === null) return missing('score', lang)
  const shown = Math.round(score)
  const { caution, danger } = RISK_THRESHOLDS.score
  const level: SignalLevel = shown < danger ? 'danger' : shown < caution ? 'caution' : 'ok'
  const copy = COPY[lang]
  return {
    id: 'score',
    label: copy.labels.score,
    level,
    missing: false,
    note: copy.score(shown, level),
    value: formatScore(score, lang),
  }
}

function liquiditySignal(largestPool: number | null, lang: UiLanguage): RiskSignal {
  if (largestPool === null) return missing('liquidity', lang)
  const { caution, danger } = RISK_THRESHOLDS.largestPoolUsd
  const level: SignalLevel = largestPool < danger ? 'danger' : largestPool < caution ? 'caution' : 'ok'
  const usd = formatUsd(largestPool, lang)
  const copy = COPY[lang]
  return {
    id: 'liquidity',
    label: copy.labels.liquidity,
    level,
    missing: false,
    note: copy.liquidity(usd, level),
    value: usd,
  }
}

function honeypotSignal(honeypot: TokenCardData['honeypot'], lang: UiLanguage): RiskSignal {
  if (honeypot === null) return missing('honeypot', lang)
  const copy = COPY[lang]
  const flagged = honeypot === 'yes'
  return {
    id: 'honeypot',
    label: copy.labels.honeypot,
    level: flagged ? 'danger' : 'ok',
    missing: false,
    note: flagged ? copy.honeypot.flagged : copy.honeypot.clear,
    value: flagged ? copy.honeypot.flaggedValue : copy.honeypot.clearValue,
  }
}

function mintSignal(authority: TokenCardData['mintAuthority'], lang: UiLanguage): RiskSignal {
  if (authority === null) return missing('mint', lang)
  const copy = COPY[lang]
  const active = authority === 'active'
  return {
    id: 'mint',
    label: copy.labels.mint,
    level: active ? 'caution' : 'ok',
    missing: false,
    note: active ? copy.mint.active : copy.mint.closed,
    value: active ? copy.mint.activeValue : copy.mint.closedValue,
  }
}

function freezeSignal(authority: TokenCardData['freezeAuthority'], lang: UiLanguage): RiskSignal {
  if (authority === null) return missing('freeze', lang)
  const copy = COPY[lang]
  const active = authority === 'active'
  return {
    id: 'freeze',
    label: copy.labels.freeze,
    level: active ? 'danger' : 'ok',
    missing: false,
    note: active ? copy.freeze.active : copy.freeze.closed,
    value: active ? copy.freeze.activeValue : copy.freeze.closedValue,
  }
}

function concentrationSignal(top10: number | null, lang: UiLanguage): RiskSignal {
  if (top10 === null) return missing('concentration', lang)
  const shown = shownPercent(top10)
  const { caution, danger } = RISK_THRESHOLDS.top10Percent
  const level: SignalLevel = shown > danger ? 'danger' : shown > caution ? 'caution' : 'ok'
  const copy = COPY[lang]
  const share = formatPercent(top10, lang)
  return {
    id: 'concentration',
    label: copy.labels.concentration,
    level,
    missing: false,
    note: copy.concentration(share, level),
    value: share,
  }
}

function developerSignal(share: number | null, lang: UiLanguage): RiskSignal {
  if (share === null) return missing('developer', lang)
  const shown = shownPercent(share)
  const { caution, danger } = RISK_THRESHOLDS.developerPercent
  const level: SignalLevel = shown > danger ? 'danger' : shown > caution ? 'caution' : 'ok'
  const copy = COPY[lang]
  const text = formatPercent(share, lang)
  return {
    id: 'developer',
    label: copy.labels.developer,
    level,
    missing: false,
    note: copy.developer(text, level),
    value: text,
  }
}

function ageSignal(ageMs: number | null, lang: UiLanguage): RiskSignal {
  if (ageMs === null) return missing('age', lang)
  const { caution, danger } = RISK_THRESHOLDS.ageMs
  const level: SignalLevel = ageMs < danger ? 'danger' : ageMs < caution ? 'caution' : 'ok'
  const copy = COPY[lang]
  const age = formatAge(ageMs, lang)
  return { id: 'age', label: copy.labels.age, level, missing: false, note: copy.age(age, level), value: age }
}

/** Liquidity of the token's largest pool, or null when no pool has data. */
export function largestPoolUsd(card: TokenCardData): number | null {
  const values = card.pools.map((pool) => pool.liquidityUsd).filter((value): value is number => value !== null)
  return values.length === 0 ? null : Math.max(...values)
}

/**
 * Age of the token's oldest pool at the card's "as of" time, or null without dates. The card
 * knows only the token's largest pools, so this is a lower bound for the token's age.
 */
export function oldestPoolAgeMs(card: TokenCardData): number | null {
  const reference = Date.parse(card.asOf)
  const created = card.pools
    .map((pool) => (pool.createdAt === null ? Number.NaN : Date.parse(pool.createdAt)))
    .filter((time) => Number.isFinite(time))
  if (!Number.isFinite(reference) || created.length === 0) return null
  return Math.max(0, reference - Math.min(...created))
}

export function riskSignals(card: TokenCardData, lang: UiLanguage = 'en'): RiskSignal[] {
  return [
    scoreSignal(card.gtScore, lang),
    liquiditySignal(largestPoolUsd(card), lang),
    honeypotSignal(card.honeypot, lang),
    mintSignal(card.mintAuthority, lang),
    freezeSignal(card.freezeAuthority, lang),
    concentrationSignal(card.holders.top10, lang),
    developerSignal(card.developerSharePercent, lang),
    ageSignal(oldestPoolAgeMs(card), lang),
  ]
}

export function cardState(signals: RiskSignal[]): CardState {
  if (signals.some((signal) => signal.level === 'danger')) return 'danger'
  if (signals.some((signal) => signal.level === 'caution')) return 'caution'
  return 'calm'
}

export const CARD_STATE_TEXT: Record<CardState, string> = EN.states

export function cardStateText(state: CardState, lang: UiLanguage = 'en'): string {
  return COPY[lang].states[state]
}

/** "a", "a and b", "a, b and c". */
function listOf(items: string[], and: string): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} ${and} ${items.at(-1)}`
}

/**
 * Two sentences for the reader, built from the same facts as the signals (templates, no AI). The
 * liquidity is that of the largest pools, both sides of each pair, as in the "Largest pool" signal:
 * the token's own total counts only its side of every pool and would read smaller than one pool.
 */
export function explainCard(card: TokenCardData, signals: RiskSignal[], lang: UiLanguage = 'en'): [string, string] {
  const copy = COPY[lang]
  const name =
    card.symbol && card.symbol.toLowerCase() !== card.name.toLowerCase() ? `${card.name} (${card.symbol})` : card.name
  const pools = card.pools.map((pool) => pool.liquidityUsd).filter((value): value is number => value !== null)
  const facts = [
    pools.length === 0
      ? null
      : copy.facts.liquidity(
          formatUsd(
            pools.reduce((sum, value) => sum + value, 0),
            lang,
          ),
          pools.length,
        ),
    card.volume24hUsd === null ? null : copy.facts.volume(formatUsd(card.volume24hUsd, lang)),
    card.holders.count === null ? null : copy.facts.holders(groupDigits(card.holders.count, lang)),
  ].filter((fact): fact is string => fact !== null)
  const first = facts.length === 0 ? copy.littleMarketData(name) : copy.first(name, listOf(facts, copy.and))

  const measured = signals.filter((signal) => !signal.missing)
  const worst =
    measured.find((signal) => signal.level === 'danger') ?? measured.find((signal) => signal.level === 'caution')
  // A label inside a sentence: "Token age" becomes "token age", "GT Score" stays as it is.
  const unknown = signals
    .filter((signal) => signal.missing)
    .map((signal) => (/^[A-Z]{2}/.test(signal.label) ? signal.label : lower(signal.label)))
  const second = worst ? `${worst.note}.` : unknown.length > 0 ? copy.unknown(listOf(unknown, copy.and)) : copy.none
  return [first, second]
}
