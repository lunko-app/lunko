import type { SignalLevel } from '@/features/market/util/risk-signals'
import type { UiLanguage } from '@/i18n/language'

// The words of the Living Card and its "Details" (P-17). Terms follow the glossary: Living Card,
// "as of", Details. Market data always names its source and time (A-10).

export interface MarketCopy {
  thinking: string
  unavailable: string
  tryAgain: string
  signalsTitle: string
  signalsBody: string
  level: Record<SignalLevel, string>
  littleData: string
  details: string
  hideDetails: string
  asOf: (time: string) => string
  notVerdict: string
  aboutToken: string
  tokenAddress: string
  network: string
  in24h: string
  holders: string
  holdersInfo: string
  ranges: { '7': string; '30': string; max: string }
  rangeLabel: (range: string) => string
  span: (range: '7' | '30' | 'max', since: number) => string
  holdersChartLabel: (summary: string, from: string, to: string) => string
  distribution: { top10: string; top11to20: string; top21to40: string; rest: string }
  largestHolders: string
  wallet: string
  showAll: (count: number) => string
  /** The folded line under the signals that need a look: "6 more signals are OK". */
  calmMore: (count: number) => string
  /** The same line when no signal needs a look. */
  calmAll: (count: number) => string
  showFewer: string
  loading: string
  liquidity: string
  liquidityInfo: string
  liquidityTotal: (usd: string, symbol: string) => string
  /** SOL, USDC and USDT against the token in its largest pools: the figure of the risk signal. */
  liquidityPaired: (usd: string) => string
  /** Added under (i) when that figure is shown. */
  liquidityPairedInfo: string
  volume24h: string
  lockedAll: (pools: number) => string
  lockedSome: (known: number, total: number) => string
  lockedNone: string
  poolLiquidity: string
  buys: string
  sells: string
  locked: string
  marketCap: string
  detailsAsOf: (time: string) => string
  gtScore: string
  /** GT Score by parts in "Details" (P-17); what each part is lives under (i). */
  gtScoreParts: { title: string; info: string; pool: string; transaction: string; holders: string; tokenInfo: string }
  /** A token the provider gives neither a name nor a symbol. */
  unnamedToken: string
}

const MONTH = { en: 'en-US', uk: 'uk-UA' } as const

const EN: MarketCopy = {
  aboutToken: 'About this token',
  asOf: (time) => `As of ${time}`,
  buys: 'buys',
  details: 'Details',
  detailsAsOf: (time) => `Holder and pool data as of ${time}`,
  distribution: { rest: 'Everyone else', top10: 'Top 10', top11to20: '11–20', top21to40: '21–40' },
  gtScore: 'GT Score',
  gtScoreParts: {
    holders: 'Holders',
    info: 'GeckoTerminal rates each part from 0 to 100: the pools, the trading, the holders and the info published about the token. The total follows its own method and is not the average of the parts.',
    pool: 'Pools',
    title: 'GT Score by parts',
    tokenInfo: 'Token info',
    transaction: 'Trading',
  },
  hideDetails: 'Hide details',
  holders: 'Holders',
  holdersChartLabel: (summary, from, to) => `Holders ${summary}: from ${from} to ${to}`,
  holdersInfo:
    'The wallets that hold the most of this token and their share of all tokens; exchanges and protocols are named when known.',
  in24h: '24h',
  largestHolders: 'Largest holders',
  level: { caution: 'Caution', danger: 'Danger', ok: 'OK', unknown: 'Not counted' },
  liquidity: 'Liquidity',
  liquidityInfo:
    "A pool holds this token and another one: the first figure counts only this token across all pools, each pool's figure counts both. Locked money can't be taken out by the pool's owners for now; that share updates once a day. Pools with impossible figures are left out.",
  liquidityPaired: (usd) => `${usd} of SOL, USDC and USDT against it in the largest pools`,
  liquidityPairedInfo:
    'The risk signal counts only SOL, USDC and USDT against this token: anyone who can create more of a token can inflate its own side, but not the money side.',
  liquidityTotal: (usd, symbol) => `${usd} of ${symbol} in all pools`,
  littleData: 'little data',
  loading: 'Loading…',
  locked: 'locked',
  lockedAll: (pools) => (pools === 1 ? 'Locked in the largest pool' : `Locked in the ${pools} largest pools`),
  lockedNone: 'Locked liquidity',
  lockedSome: (known, total) => `Locked in ${known} of ${total} largest pools`,
  marketCap: 'Market cap',
  network: 'Network',
  notVerdict: 'Risk signals, not a verdict',
  poolLiquidity: 'Liquidity',
  rangeLabel: (range) => `Holders over ${range}`,
  ranges: { '30': '30 days', '7': '7 days', max: 'All time' },
  sells: 'sells',
  showAll: (count) => `Show all ${count}`,
  calmAll: (count) => `All ${count} signals are OK`,
  calmMore: (count) => `${count} more ${count === 1 ? 'signal is' : 'signals are'} OK`,
  showFewer: 'Show fewer',
  signalsBody:
    "Risk signals, not a verdict. Each line is one check of public market data; a check without a result is not counted. GT Score is GeckoTerminal's rating of a token's pools, trading, holders and published info.",
  signalsTitle: 'What the signals mean',
  span: (range, since) =>
    range === 'max'
      ? `since ${new Date(since).toLocaleDateString(MONTH.en, { month: 'short', year: 'numeric' })}`
      : range === '30'
        ? 'in 30 days'
        : 'in 7 days',
  thinking: 'Lunko is reading market data…',
  tokenAddress: 'Token address',
  tryAgain: 'Try again',
  unavailable: 'Market data is not available right now.',
  unnamedToken: 'Unnamed token',
  volume24h: '24h volume',
  wallet: 'Wallet',
}

/** "сигнал у нормі", "сигнали в нормі" or "сигналів у нормі" after a number (plural, then у/в). */
function calmUk(count: number): string {
  const last = count % 10
  const lastTwo = count % 100
  if (last === 1 && lastTwo !== 11) return 'сигнал у нормі'
  if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return 'сигнали в нормі'
  return 'сигналів у нормі'
}

const UK: MarketCopy = {
  aboutToken: 'Про токен',
  asOf: (time) => `Станом на ${time}`,
  buys: 'купівлі',
  details: 'Детально',
  detailsAsOf: (time) => `Дані власників і пулів станом на ${time}`,
  distribution: { rest: 'Решта', top10: 'Топ-10', top11to20: '11–20', top21to40: '21–40' },
  gtScore: 'GT Score',
  gtScoreParts: {
    holders: 'Власники',
    info: 'GeckoTerminal оцінює кожну частину від 0 до 100: пули, торгівлю, власників і опубліковані дані про токен. Загальна оцінка має власний метод і не є середнім із частин.',
    pool: 'Пули',
    title: 'GT Score за частинами',
    tokenInfo: 'Дані токена',
    transaction: 'Торгівля',
  },
  hideDetails: 'Згорнути',
  holders: 'Власники',
  holdersChartLabel: (summary, from, to) => `Власники ${summary}: від ${from} до ${to}`,
  holdersInfo:
    'Гаманці, що тримають найбільше цього токена, і їхня частка від усіх токенів; біржі й протоколи названо, коли це відомо.',
  in24h: 'за добу',
  largestHolders: 'Найбільші власники',
  level: { caution: 'Увага', danger: 'Ризик', ok: 'Норма', unknown: 'Не враховано' },
  liquidity: 'Ліквідність',
  liquidityInfo:
    'Пул тримає цей токен і ще один: перша цифра рахує лише цей токен в усіх пулах, цифра пулу — обидва. Заблоковані кошти власники пулу поки не можуть забрати; ця частка оновлюється раз на добу. Пули з неможливими цифрами не показано.',
  liquidityPaired: (usd) => `SOL, USDC і USDT проти нього в найбільших пулах: ${usd}`,
  liquidityPairedInfo:
    'Сигнал ризику рахує лише SOL, USDC і USDT проти цього токена: хто може випускати токен, той роздує його власну сторону, але не сторону грошей.',
  liquidityTotal: (usd, symbol) => `${symbol} в усіх пулах: ${usd}`,
  littleData: 'мало даних',
  loading: 'Завантаження…',
  locked: 'заблоковано',
  lockedAll: (pools) => (pools === 1 ? 'Заблоковано в найбільшому пулі' : `Заблоковано в ${pools} найбільших пулах`),
  lockedNone: 'Заблокована ліквідність',
  lockedSome: (known, total) => `Заблоковано в ${known} з ${total} найбільших пулів`,
  marketCap: 'Капіталізація',
  network: 'Мережа',
  notVerdict: 'Сигнали ризику, а не вирок',
  poolLiquidity: 'Ліквідність',
  rangeLabel: (range) => `Власники за ${range}`,
  ranges: { '30': '30 днів', '7': '7 днів', max: 'Увесь час' },
  sells: 'продажі',
  showAll: (count) => `Показати всіх ${count}`,
  calmAll: (count) => `Усі ${count} ${calmUk(count)}`,
  calmMore: (count) => `Ще ${count} ${calmUk(count)}`,
  showFewer: 'Згорнути',
  signalsBody:
    'Сигнали ризику, а не вирок. Кожен рядок — одна перевірка відкритих даних ринку; перевірку без результату не враховано. GT Score — оцінка GeckoTerminal: пули, торгівля, власники й опубліковані дані токена.',
  signalsTitle: 'Що означають сигнали',
  span: (range, since) =>
    range === 'max'
      ? `з ${new Date(since).toLocaleDateString(MONTH.uk, { month: 'short', year: 'numeric' })}`
      : range === '30'
        ? 'за 30 днів'
        : 'за 7 днів',
  thinking: 'Lunko читає дані ринку…',
  tokenAddress: 'Адреса токена',
  tryAgain: 'Спробувати ще',
  unavailable: 'Дані ринку зараз недоступні.',
  unnamedToken: 'Токен без назви',
  volume24h: 'Обсяг за добу',
  wallet: 'Гаманець',
}

export const MARKET_COPY: Record<UiLanguage, MarketCopy> = { en: EN, uk: UK }
