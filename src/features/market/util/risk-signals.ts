import type { TokenCardData } from '@/features/market/data-access/token-card'
import type { HolderRole, TopHolder } from '@/features/market/data-access/token-details'
import { formatAge, formatPercent, formatScore, formatUsd, groupDigits, noData } from '@/features/market/util/format'
import { isRegulatedIssuer } from '@/features/market/util/regulated-issuers'
import { CATALOGS } from '@/i18n/catalogs'
import type { SourceLanguage, UiLanguage } from '@/i18n/language'

// The risk engine of a Living Card: fixed rules, thresholds of proposal v0.2, over GT Score,
// the money in the token's pools (SOL, USDC and USDT against it), the honeypot check, issuer rights, holder
// concentration, the developer's share and the token's age. It runs on the phone over the data every
// reader fetches. It gives signals, never a verdict, and never calls a token safe. Missing data is
// shown as "No data", never as zero, and counts as a caution with a "little data" note; only a
// honeypot check or a developer share without a result is left out of the state, because the
// provider has neither for most Solana tokens. The top-10 share counts ordinary holders only
// (calibration v0.2): pools, exchanges, a regulated issuer's own accounts and burn addresses are
// left out. The words come in English or Ukrainian; the rules are one.

/** `unknown`: the check has no result and is not counted in the card's state. */
export type SignalLevel = 'ok' | 'caution' | 'danger' | 'unknown'
export type CardState = 'calm' | 'caution' | 'danger'
export type SignalId =
  'score' | 'liquidity' | 'honeypot' | 'mint' | 'freeze' | 'concentration' | 'developer' | 'age' | 'native'

export interface RiskSignal {
  id: SignalId
  label: string
  value: string
  level: SignalLevel
  /** One plain sentence about this signal for this token, without a final full stop. */
  note: string
  /** The provider had no data: the value is "No data" and the level a caution (little data) or unknown. */
  missing: boolean
}

const DAY = 24 * 3_600_000

/** Thresholds of the risk rules, proposal v0.2, to be calibrated on a sample of tokens. */
export const RISK_THRESHOLDS = {
  /** GT Score in whole points, as shown: caution 40–69, danger below 40. */
  score: { caution: 70, danger: 40 },
  /**
   * SOL, USDC and USDT against the token in its pools, USD (the token's own side, until the answer
   * gives pool composition): caution below $10K, danger below $1K. In a fair pool both sides are
   * worth about the same, so one threshold fits both.
   */
  liquidityUsd: { caution: 10_000, danger: 1_000 },
  /** Share of the 10 largest ordinary holders, %: caution above 50, danger above 80. */
  top10Percent: { caution: 50, danger: 80 },
  /** The developer's share of the supply, %: caution above 10, danger above 30. */
  developerPercent: { caution: 10, danger: 30 },
  /** The token's age, from the oldest sign of it: caution under 7 days, danger under 24 hours. */
  ageMs: { caution: 7 * DAY, danger: DAY },
} as const

export interface RiskCopy {
  labels: Record<Exclude<SignalId, 'native'>, string>
  littleData: (note: string) => string
  /** Why a fact is missing; a honeypot check or developer share without a result has its own words and is not counted. */
  missingNotes: Record<Exclude<SignalId, 'honeypot' | 'developer' | 'native'>, string>
  /** Native SOL in place of the signals its pools would give: they trade wrapped SOL and do not describe the coin. */
  nativeCoin: { label: string; note: string }
  score: (shown: number, level: SignalLevel) => string
  liquidity: (usd: string, level: SignalLevel) => string
  /** Why liquidity is missing when the answer has the pools' composition but no pool against money. */
  noMoneyPools: string
  honeypot: { flagged: string; flaggedValue: string; clear: string; clearValue: string; unknown: string }
  mint: { active: string; activeValue: string; closed: string; closedValue: string }
  freeze: { active: string; activeValue: string; closed: string; closedValue: string; regulated: string }
  concentration: (share: string, level: SignalLevel) => string
  /** The top-10 label when the share counts every holder (no holder list): the number says what it counts. */
  concentrationAllLabel: string
  /** The share of the 10 largest ordinary holders; `issuer`: a regulated issuer's own accounts are left out too. */
  concentrationOrdinary: (share: string, level: SignalLevel, issuer: boolean) => string
  developer: (share: string, level: SignalLevel) => string
  developerUnknown: string
  age: (age: string, level: SignalLevel) => string
  states: Record<CardState, string>
  and: string
  facts: {
    liquidity: (usd: string) => string
    volume: (usd: string) => string
    holders: (count: string, value: number) => string
  }
  /** The labels of the three figures on the card's face, in place of the first sentence. */
  figures: { pools: string; trading: string; holders: string }
  first: (name: string, facts: string) => string
  littleMarketData: (name: string) => string
  unknown: (labels: string) => string
  none: string
  /** No signal, and a check had no result: the sentence says so rather than keep quiet. */
  noneWithout: (labels: string, count: number) => string
  /** A token the provider gives neither a name nor a symbol. */
  unnamed: string
}

const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`
const upper = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`

const EN: RiskCopy = {
  age: (age, level) => {
    const seen = `on the market for ${lower(age)}`
    return level === 'danger' ? `A very new token: ${seen}` : level === 'caution' ? `A new token: ${seen}` : upper(seen)
  },
  and: 'and',
  concentration: (share, level) => {
    const text = `The 10 largest holders have ${share} of the supply`
    return level === 'danger' ? `${text}: most of it` : level === 'caution' ? `${text} and can move the price` : text
  },
  concentrationAllLabel: 'Top 10, all holders',
  concentrationOrdinary: (share, level, issuer) => {
    const others = issuer ? 'pools, exchanges and the issuer' : 'pools and exchanges'
    const text = `The 10 largest holders other than ${others} have ${share} of the supply`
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
  developerUnknown: "There is no data on the developer's share, so it is not counted",
  facts: {
    holders: (count, value) => `${count} ${value === 1 ? 'holder' : 'holders'}`,
    liquidity: (usd) => `${usd} of SOL, USDC and USDT in its pools`,
    volume: (usd) => `${usd} traded in 24 hours`,
  },
  figures: { holders: 'Holders', pools: 'In pools', trading: 'Traded in 24h' },
  first: (name, facts) => `${name} has ${facts}.`,
  freeze: {
    active: "The issuer can freeze holders' tokens",
    activeValue: 'Possible',
    closed: "No one can freeze holders' tokens",
    closedValue: 'Renounced',
    regulated: 'The issuer can freeze this token. Regulated stablecoins and tokenized stocks work this way',
  },
  honeypot: {
    clear: 'The honeypot check found no sign that selling is blocked',
    clearValue: 'Not flagged',
    flagged: 'The honeypot check flags this token: selling may be blocked',
    flaggedValue: 'Flagged',
    unknown: 'The check for blocked selling has no result for this token, so it is not counted',
  },
  labels: {
    age: 'Token age',
    concentration: 'Top 10 holders',
    developer: 'Developer share',
    freeze: 'Freezing',
    honeypot: 'Honeypot check',
    liquidity: 'Liquidity',
    mint: 'Minting',
    score: 'GT Score',
  },
  liquidity: (usd, level) => {
    const held = `${usd} of SOL, USDC and USDT`
    return level === 'danger'
      ? `Its pools hold only ${held}: even a small trade can move the price a lot`
      : level === 'caution'
        ? `Its pools hold ${held}: one trade can move the price a lot`
        : `Its pools hold ${held}`
  },
  nativeCoin: {
    label: 'Network coin',
    note: 'SOL is the Solana network’s own coin, so its trading pools do not describe it',
  },
  noMoneyPools: 'none of its largest pools is against SOL, USDC or USDT',
  littleData: (note) => `Little data: ${note}`,
  littleMarketData: (name) => `There is little market data on ${name} yet.`,
  mint: {
    active: 'The issuer can still create new tokens',
    activeValue: 'Possible',
    closed: 'No one can create new tokens',
    closedValue: 'Renounced',
  },
  missingNotes: {
    age: 'no dates of its pools or first holders',
    concentration: 'there is no holder data yet',
    freeze: "no data on who can freeze holders' tokens",
    liquidity: 'there is no pool data for this token',
    mint: 'no data on who can create new tokens',
    score: 'there is no score for this token yet',
  },
  none: 'None of the checks below shows a notable risk signal.',
  noneWithout: (labels, count) =>
    `None of the checks below shows a notable risk signal, but the ${labels} ${count === 1 ? 'has' : 'have'} no result.`,
  // What GT Score measures is said once, under (i) of the signals; the sentence keeps the grade.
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
  unnamed: 'Unnamed token',
}

/** "власник", "власники" or "власників" after a number. */
function holdersUk(count: number): string {
  const last = count % 10
  const lastTwo = count % 100
  if (last === 1 && lastTwo !== 11) return 'власник'
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return 'власники'
  return 'власників'
}

const UK: RiskCopy = {
  age: (age, level) =>
    level === 'danger'
      ? `Дуже новий токен: на ринку ${lower(age)}`
      : level === 'caution'
        ? `Новий токен: на ринку ${lower(age)}`
        : `На ринку ${lower(age)}`,
  and: 'і',
  concentration: (share, level) => {
    const text = `10 найбільших власників мають ${share} усіх токенів`
    return level === 'danger' ? `${text}: більшу частину` : level === 'caution' ? `${text} і можуть зрушити ціну` : text
  },
  concentrationAllLabel: 'Топ-10 усіх власників',
  concentrationOrdinary: (share, level, issuer) => {
    const others = issuer ? 'пулів, бірж і емітента' : 'пулів і бірж'
    const text = `10 найбільших власників, крім ${others}, мають ${share} усіх токенів`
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
  developerUnknown: 'Даних про частку розробника немає, тож її не враховано',
  facts: {
    holders: (count, value) => `${count} ${holdersUk(value)}`,
    liquidity: (usd) => `${usd} SOL, USDC і USDT у пулах`,
    volume: (usd) => `${usd} торгів за добу`,
  },
  figures: { holders: 'Власники', pools: 'У пулах', trading: 'Торги за добу' },
  first: (name, facts) => `${name}: ${facts}.`,
  freeze: {
    active: 'Емітент може заморозити токени власників',
    activeValue: 'Можливе',
    closed: 'Ніхто не може заморозити токени власників',
    closedValue: 'Закрито',
    regulated: 'Емітент може заморозити токен. Так працюють регульовані стейблкоїни й токенізовані акції',
  },
  honeypot: {
    clear: 'Перевірка не знайшла ознак, що продаж заблоковано',
    clearValue: 'Не позначено',
    flagged: 'Перевірка позначає цей токен як пастку: продаж може бути заблоковано',
    flaggedValue: 'Позначено',
    unknown: 'Перевірка на заблокований продаж не має результату для цього токена, тож її не враховано',
  },
  labels: {
    age: 'Вік токена',
    concentration: 'Топ-10 власників',
    developer: 'Частка розробника',
    freeze: 'Заморожування',
    honeypot: 'Перевірка на пастку',
    liquidity: 'Ліквідність',
    mint: 'Випуск токенів',
    score: 'GT Score',
  },
  liquidity: (usd, level) => {
    const held = `${usd} SOL, USDC і USDT проти цього токена`
    return level === 'danger'
      ? `У пулах лише ${held}: навіть мала угода може сильно зрушити ціну`
      : level === 'caution'
        ? `У пулах ${held}: одна угода може сильно зрушити ціну`
        : `У пулах ${held}`
  },
  nativeCoin: {
    label: 'Монета мережі',
    note: 'SOL — власна монета мережі Solana, тому торгові пули не описують саму монету',
  },
  noMoneyPools: 'жоден із найбільших пулів не торгується проти SOL, USDC чи USDT',
  littleData: (note) => `Мало даних: ${note}`,
  littleMarketData: (name) => `Про ${name} поки мало ринкових даних.`,
  mint: {
    active: 'Емітент досі може випускати нові токени',
    activeValue: 'Можливий',
    closed: 'Ніхто не може випустити нові токени',
    closedValue: 'Закрито',
  },
  missingNotes: {
    age: 'немає дат його пулів чи перших власників',
    concentration: 'ще немає даних про власників',
    freeze: 'немає даних, хто може заморожувати токени власників',
    liquidity: 'немає даних про пули цього токена',
    mint: 'немає даних, хто може випускати нові токени',
    score: 'для цього токена ще немає оцінки',
  },
  none: 'Жодна з перевірок нижче не показує помітного сигналу ризику.',
  noneWithout: (labels, count) =>
    `Жодна з перевірок нижче не показує помітного сигналу ризику, а ${labels} не ${count === 1 ? 'має' : 'мають'} результату.`,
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
  unnamed: 'Токен без назви',
}

export const RISK_COPY: Record<SourceLanguage, RiskCopy> = { en: EN, uk: UK }

/** The signal words in a language: the source for English and Ukrainian, the catalog otherwise. */
function riskCopy(lang: UiLanguage): RiskCopy {
  return lang === 'en' || lang === 'uk' ? RISK_COPY[lang] : CATALOGS[lang].risk
}

/** A percentage as shown (one decimal), so the level always matches the number on screen. */
const shownPercent = (value: number) => Number(value.toFixed(1))

function missing(id: Exclude<SignalId, 'honeypot' | 'developer' | 'native'>, lang: UiLanguage): RiskSignal {
  const copy = riskCopy(lang)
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
  const copy = riskCopy(lang)
  return {
    id: 'score',
    label: copy.labels.score,
    level,
    missing: false,
    note: copy.score(shown, level),
    value: formatScore(score, lang),
  }
}

/**
 * The liquidity the rules use: SOL, USDC and USDT against the token, from the pools' composition.
 * The token's own side is never used: whoever can mint the token inflates it for free (a fake MONERO
 * read $28.4K that way). Without the composition, or without a pool against money, it is no data.
 */
export function liquidityOf(card: TokenCardData): { usd: number | null; paired: boolean } {
  if (card.pairedLiquidity === null) return { paired: false, usd: null }
  return { paired: true, usd: card.pairedLiquidity.pools === 0 ? null : card.pairedLiquidity.usd }
}

function liquiditySignal(card: TokenCardData, lang: UiLanguage): RiskSignal {
  const copy = riskCopy(lang)
  const { paired, usd: liquidity } = liquidityOf(card)
  if (liquidity === null) {
    const signal = missing('liquidity', lang)
    return paired ? { ...signal, note: copy.littleData(copy.noMoneyPools) } : signal
  }
  const { caution, danger } = RISK_THRESHOLDS.liquidityUsd
  const level: SignalLevel = liquidity < danger ? 'danger' : liquidity < caution ? 'caution' : 'ok'
  const usd = formatUsd(liquidity, lang)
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
  const copy = riskCopy(lang)
  if (honeypot === null) {
    return {
      id: 'honeypot',
      label: copy.labels.honeypot,
      level: 'unknown',
      missing: true,
      note: copy.honeypot.unknown,
      value: noData(lang),
    }
  }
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
  const copy = riskCopy(lang)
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

/**
 * An issuer that can freeze holders' tokens is a danger, except a regulated stablecoin or tokenized
 * stock (by mint), which works this way by design: a caution that says so.
 */
function freezeSignal(card: TokenCardData, lang: UiLanguage): RiskSignal {
  const authority = card.freezeAuthority
  if (authority === null) return missing('freeze', lang)
  const copy = riskCopy(lang)
  const active = authority === 'active'
  const regulated = active && isRegulatedIssuer(card.mint)
  return {
    id: 'freeze',
    label: copy.labels.freeze,
    level: active ? (regulated ? 'caution' : 'danger') : 'ok',
    missing: false,
    note: regulated ? copy.freeze.regulated : active ? copy.freeze.active : copy.freeze.closed,
    value: active ? copy.freeze.activeValue : copy.freeze.closedValue,
  }
}

/** How many of the largest ordinary holders the top-10 signal adds up. */
const TOP_HOLDERS = 10

export interface HolderConcentration {
  /** The share the top-10 signal reads, %; null without holder data. */
  top10: number | null
  /** True when the holder list came and pools, exchanges, the issuer and burn addresses were left out. */
  ordinary: boolean
  /** What the listed holders left out hold, % of the supply; null without the list. */
  excluded: { poolsAndExchanges: number; issuer: number; burned: number } | null
}

/**
 * The top-10 share of the rules (calibration v0.2): the 10 largest ordinary holders in the
 * provider's list of 40, without pools, exchanges, a regulated issuer's own accounts and burn
 * addresses; a holder the provider does not label stays. Without the list, or with a share missing
 * in it, the provider's own top-10 share, every holder included.
 */
export function holderConcentration(card: TokenCardData): HolderConcentration {
  const list = card.holderList?.holders ?? []
  const fallback: HolderConcentration = { excluded: null, ordinary: false, top10: card.holders.top10 }
  if (list.length === 0) return fallback
  const ordinary = list.filter((holder) => holder.role === null).slice(0, TOP_HOLDERS)
  if (ordinary.some((holder) => holder.sharePercent === null)) return fallback
  const sum = (holders: TopHolder[]) => holders.reduce((total, holder) => total + (holder.sharePercent ?? 0), 0)
  const held = (...roles: HolderRole[]) =>
    sum(list.filter((holder) => holder.role !== null && roles.includes(holder.role)))
  return {
    excluded: { burned: held('burn'), issuer: held('issuer'), poolsAndExchanges: held('pool', 'exchange') },
    ordinary: true,
    top10: sum(ordinary),
  }
}

function concentrationSignal(card: TokenCardData, lang: UiLanguage): RiskSignal {
  const { ordinary, top10 } = holderConcentration(card)
  if (top10 === null) return missing('concentration', lang)
  const shown = shownPercent(top10)
  const { caution, danger } = RISK_THRESHOLDS.top10Percent
  const level: SignalLevel = shown > danger ? 'danger' : shown > caution ? 'caution' : 'ok'
  const copy = riskCopy(lang)
  const share = formatPercent(top10, lang)
  return {
    id: 'concentration',
    // Without the holder list the provider's share counts every holder, and the label says so.
    label: ordinary ? copy.labels.concentration : copy.concentrationAllLabel,
    level,
    missing: false,
    note: ordinary
      ? copy.concentrationOrdinary(share, level, isRegulatedIssuer(card.mint))
      : copy.concentration(share, level),
    value: share,
  }
}

/**
 * The developer's share. Most tokens name no developer at the provider: a missing share is not
 * counted, like a honeypot check without a result (calibration v0.2).
 */
function developerSignal(share: number | null, lang: UiLanguage): RiskSignal {
  const copy = riskCopy(lang)
  if (share === null) {
    return {
      id: 'developer',
      label: copy.labels.developer,
      level: 'unknown',
      missing: true,
      note: copy.developerUnknown,
      value: noData(lang),
    }
  }
  const shown = shownPercent(share)
  const { caution, danger } = RISK_THRESHOLDS.developerPercent
  const level: SignalLevel = shown > danger ? 'danger' : shown > caution ? 'caution' : 'ok'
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
  const copy = riskCopy(lang)
  const age = formatAge(ageMs, lang)
  return { id: 'age', label: copy.labels.age, level, missing: false, note: copy.age(age, level), value: age }
}

/**
 * The token's age at the card's "as of" time, from the oldest sign that it existed: a pool's date or
 * the first week of its holder history. Each is a lower bound, so the age is one too; null when
 * neither is known. A date after "as of" says nothing and is skipped; with an unreadable "as of" no
 * date passes, so the age is unknown.
 */
export function tokenAgeMs(card: TokenCardData): number | null {
  const reference = Date.parse(card.asOf)
  const seen = [...card.pools.map((pool) => pool.createdAt), card.holdersSeenBy]
    .map((time) => (time === null ? Number.NaN : Date.parse(time)))
    .filter((time) => Number.isFinite(time) && time <= reference)
  return seen.length === 0 ? null : reference - Math.min(...seen)
}

/** Native SOL (wrapped, by mint): the Solana network's own coin. */
const NATIVE_SOL = 'So11111111111111111111111111111111111111112'

/**
 * The signals of a token. Native SOL keeps only what describes the coin itself (the score, its mint and freeze
 * rights) and a plain line that it is the network's own coin: the liquidity, the honeypot check, the top-10
 * holders and the age come from the pools and holders of wrapped SOL, and no one developed it.
 */
export function riskSignals(card: TokenCardData, lang: UiLanguage = 'en'): RiskSignal[] {
  if (card.mint === NATIVE_SOL) {
    const copy = riskCopy(lang).nativeCoin
    return [
      scoreSignal(card.gtScore, lang),
      mintSignal(card.mintAuthority, lang),
      freezeSignal(card, lang),
      { id: 'native', label: copy.label, level: 'ok', missing: false, note: copy.note, value: 'SOL' },
    ]
  }
  return [
    scoreSignal(card.gtScore, lang),
    liquiditySignal(card, lang),
    honeypotSignal(card.honeypot, lang),
    mintSignal(card.mintAuthority, lang),
    freezeSignal(card, lang),
    concentrationSignal(card, lang),
    developerSignal(card.developerSharePercent, lang),
    ageSignal(tokenAgeMs(card), lang),
  ]
}

export function cardState(signals: RiskSignal[]): CardState {
  if (signals.some((signal) => signal.level === 'danger')) return 'danger'
  if (signals.some((signal) => signal.level === 'caution')) return 'caution'
  return 'calm'
}

/**
 * How a card lists its signals: the ones that need a look stay open, danger first, then caution; a
 * check without a result stays in view after them, quiet; the OK ones fold into one line.
 */
/**
 * The card's face: what needs a look stays open, danger first; what is OK folds into one line. A check without a
 * result ("No data", not counted) is not on the face: it waits in "Details" and under (i).
 */
export function signalRows(signals: RiskSignal[]): {
  open: RiskSignal[]
  folded: RiskSignal[]
  unchecked: RiskSignal[]
  allOk: boolean
} {
  const of = (level: SignalLevel) => signals.filter((signal) => signal.level === level)
  const folded = of('ok')
  return {
    allOk: folded.length === signals.length,
    folded,
    open: [...of('danger'), ...of('caution')],
    unchecked: of('unknown'),
  }
}

export const CARD_STATE_TEXT: Record<CardState, string> = EN.states

export function cardStateText(state: CardState, lang: UiLanguage = 'en'): string {
  return riskCopy(lang).states[state]
}

/** "a", "a and b", "a, b and c". */
function listOf(items: string[], and: string): string {
  return items.length <= 1 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} ${and} ${items.at(-1)}`
}

/** A note as a sentence: a full stop, unless it already ends with an abbreviation's ("3+ дн."). */
const sentence = (note: string) => (note.endsWith('.') ? note : `${note}.`)

/**
 * The card's face: three figures in place of the first sentence — the money in the pools
 * (the same measure as the liquidity signal), the trading in 24 hours and the holders. A figure the provider does not
 * give is left out. The GT Score is not among them: it has its own signal row.
 */
export function cardFigures(card: TokenCardData, lang: UiLanguage = 'en'): { label: string; value: string }[] {
  const copy = riskCopy(lang)
  const liquidity = liquidityOf(card)
  const figures = [
    liquidity.usd === null ? null : { label: copy.figures.pools, value: formatUsd(liquidity.usd, lang) },
    card.volume24hUsd === null ? null : { label: copy.figures.trading, value: formatUsd(card.volume24hUsd, lang) },
    card.holders.count === null ? null : { label: copy.figures.holders, value: groupDigits(card.holders.count, lang) },
  ]
  return figures.filter((figure): figure is { label: string; value: string } => figure !== null)
}

/**
 * Two sentences for the reader, built from the same facts as the signals (templates, no AI). On the card they
 * are what a screen reader says for the row of figures; a card without any figure shows them.
 * The first gives the same liquidity as the signal, the token's trading and its holders; the
 * second names the strongest signal, or what has little data, or says no check shows a signal (and
 * names a check that had no result).
 */
export function explainCard(card: TokenCardData, signals: RiskSignal[], lang: UiLanguage = 'en'): [string, string] {
  const copy = riskCopy(lang)
  const title = card.name || copy.unnamed
  const name =
    card.symbol && card.symbol.toLowerCase() !== card.name.toLowerCase() ? `${title} (${card.symbol})` : title
  const liquidity = liquidityOf(card)
  const facts = [
    liquidity.usd === null ? null : copy.facts.liquidity(formatUsd(liquidity.usd, lang)),
    card.volume24hUsd === null ? null : copy.facts.volume(formatUsd(card.volume24hUsd, lang)),
    card.holders.count === null ? null : copy.facts.holders(groupDigits(card.holders.count, lang), card.holders.count),
  ].filter((fact): fact is string => fact !== null)
  const first = facts.length === 0 ? copy.littleMarketData(name) : copy.first(name, listOf(facts, copy.and))

  const measured = signals.filter((signal) => !signal.missing)
  const worst =
    measured.find((signal) => signal.level === 'danger') ?? measured.find((signal) => signal.level === 'caution')
  // Missing data that counts ("little data") is named before all else. A check without a result is
  // not counted, but a calm sentence still says it had none, so calm never reads as fully checked.
  // A label inside a sentence: "Token age" becomes "token age", "GT Score" stays as it is.
  const inSentence = (signal: RiskSignal) => (/^[A-Z]{2}/.test(signal.label) ? signal.label : lower(signal.label))
  const unknown = signals.filter((signal) => signal.missing && signal.level === 'caution').map(inSentence)
  const unchecked = signals.filter((signal) => signal.level === 'unknown').map(inSentence)
  const second = worst
    ? sentence(worst.note)
    : unknown.length > 0
      ? copy.unknown(listOf(unknown, copy.and))
      : unchecked.length > 0
        ? copy.noneWithout(listOf(unchecked, copy.and), unchecked.length)
        : copy.none
  return [first, second]
}
