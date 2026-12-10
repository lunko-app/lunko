import type { ChartMetric, ChartRange, MarketSection } from '@/features/market/data-access/market-screen'
import type { MarketWeather } from '@/features/market/util/market-weather'
import type { SourceLanguage } from '@/i18n/language'

// The words of the Market screen, asset pages and the market colour (P-15, P-17, L-02). Data lines
// keep their source and "as of" (CLAIMS §10); a tokenized stock says what it is (CLAIMS §9).

export type ListMode = 'cap' | 'trending' | 'gainers' | 'losers' | 'volume'

export interface MarketScreenCopy {
  market: string
  all: string
  back: string
  search: string
  searchPlaceholder: string
  closeSearch: string
  noResults: string
  typeMore: string
  sections: Record<MarketSection, { title: string; hint: string }>
  modes: Record<ListMode, string>
  asOf: (time: string) => string
  stale: string
  unavailable: string
  tryAgain: string
  noData: string
  in24h: string
  marketCap: string
  volume24h: string
  rank: string
  circulating: string
  maxSupply: string
  high24h: string
  low24h: string
  fdv: string
  stats: string
  about: string
  readMore: string
  buy: string
  sell: string
  cantTrade: string
  stockTitle: (ticker: string) => string
  stockNote: string
  provider: string
  riskTitle: string
  priceChange: string
  ranges: Record<ChartRange, string>
  rangeLong: Record<ChartRange, string>
  chartLabel: (period: string, change: string) => string
  chartEmpty: string
  /** The chart could not be read: said in its place, with "Try again". */
  chartFailed: string
  /** The line and candle switch, for screen readers. */
  chartLine: string
  chartCandles: string
  /** What the chart draws (T-219); market cap is shown for coins only. */
  metrics: Record<ChartMetric, string>
  /** Under the volume of a range: "разом за місяць", from `rangeLong`. */
  volumeTotal: (period: string) => string
  weather: Record<MarketWeather, string>
  weatherQuiet: string
  rainyNote: string
  weatherInfoTitle: string
  weatherInfo: string
  notAdvice: string
  openMarket: string
}

const EN: MarketScreenCopy = {
  about: 'About',
  all: 'All',
  asOf: (time) => `As of ${time}`,
  back: 'Back',
  buy: 'Buy',
  cantTrade: 'This asset has no Solana token, so it cannot be bought here.',
  chartCandles: 'Candles',
  chartFailed: 'The chart didn’t load',
  chartLine: 'Line',
  metrics: { cap: 'Market cap', price: 'Price', volume: 'Volume' },
  volumeTotal: (period) => `total ${period}`,
  chartEmpty: 'No chart data for this period',
  chartLabel: (period, change) => `Price chart ${period}: ${change}`,
  circulating: 'Circulating',
  closeSearch: 'Close search',
  fdv: 'Fully diluted value',
  high24h: '24h high',
  in24h: 'in 24h',
  low24h: '24h low',
  market: 'Market',
  marketCap: 'Market cap',
  maxSupply: 'Max supply',
  modes: { cap: 'Top', gainers: 'Gainers', losers: 'Losers', trending: 'Trending', volume: 'Volume' },
  noData: 'No data',
  noResults: 'Nothing found',
  notAdvice: 'Lunko explains. He doesn’t tell you what to buy',
  openMarket: 'Open the market',
  provider: 'Provider',
  rainyNote: 'No need to rush.',
  rangeLong: {
    '1h': 'in 1h',
    '1d': 'in 24h',
    '7d': 'in 7 days',
    '30d': 'in a month',
    '1y': 'in a year',
    max: 'all time',
  },
  ranges: { '1h': '1H', '1d': '1D', '7d': '1W', '30d': '1M', '1y': '1Y', max: 'All' },
  rank: 'Rank',
  readMore: 'More',
  riskTitle: 'Risk signals',
  priceChange: 'Price change',
  search: 'Search',
  searchPlaceholder: 'Name, ticker or address',
  sections: {
    crypto: { hint: 'Solana tokens', title: 'Crypto' },
    memes: { hint: 'Solana meme coins', title: 'Memes' },
    rwa: { hint: 'Gold, bonds, funds', title: 'RWA' },
    stocks: { hint: 'Tokenized stocks', title: 'Stocks' },
  },
  sell: 'Sell',
  stale: 'Showing the last saved data.',
  stats: 'Numbers',
  stockNote: 'A tokenized stock is not a share but a claim on the issuer. Not available in the US.',
  stockTitle: (ticker) => `Tokenized stock ${ticker}`,
  tryAgain: 'Try again',
  typeMore: 'Type at least two letters',
  unavailable: 'Market data is not available right now.',
  volume24h: 'Volume 24h',
  weather: {
    calm: 'Calm market',
    cloudy: 'Cloudy market',
    rainy: 'Rainy market',
    sunny: 'Sunny market today',
  },
  weatherInfo:
    'The market colour is how the value of the whole crypto market changed in 24 hours, from CoinGecko: sunny, calm, cloudy or rainy. A fall is weather, not an alarm.',
  weatherInfoTitle: 'Market colour',
  weatherQuiet: 'Market in 24h',
}

const UK: MarketScreenCopy = {
  about: 'Про актив',
  all: 'Усе',
  asOf: (time) => `Станом на ${time}`,
  back: 'Назад',
  buy: 'Купити',
  cantTrade: 'У цього активу немає токена в Solana, тож купити його тут не можна.',
  chartCandles: 'Свічки',
  chartFailed: 'Графік не завантажився',
  chartLine: 'Лінія',
  metrics: { cap: 'Капіталізація', price: 'Ціна', volume: 'Обсяг' },
  volumeTotal: (period) => `разом ${period}`,
  chartEmpty: 'Немає даних графіка за цей період',
  chartLabel: (period, change) => `Графік ціни ${period}: ${change}`,
  circulating: 'В обігу',
  closeSearch: 'Закрити пошук',
  fdv: 'Повна оцінка',
  high24h: 'Максимум за добу',
  in24h: 'за добу',
  low24h: 'Мінімум за добу',
  market: 'Ринок',
  marketCap: 'Капіталізація',
  maxSupply: 'Максимальна пропозиція',
  modes: { cap: 'Топ', gainers: 'Зростають', losers: 'Падають', trending: 'У тренді', volume: 'Обсяг' },
  noData: 'Немає даних',
  noResults: 'Нічого не знайдено',
  notAdvice: 'Lunko пояснює, а не радить, що купувати',
  openMarket: 'Відкрити ринок',
  provider: 'Постачальник',
  rainyNote: 'Поспішати не треба.',
  rangeLong: {
    '1h': 'за годину',
    '1d': 'за день',
    '7d': 'за тиждень',
    '30d': 'за місяць',
    '1y': 'за рік',
    max: 'за весь час',
  },
  ranges: { '1h': '1 год', '1d': '1 день', '7d': '1 тиж', '30d': '1 міс', '1y': '1 рік', max: 'Усе' },
  rank: 'Місце',
  readMore: 'Більше',
  riskTitle: 'Сигнали ризику',
  priceChange: 'Зміна ціни',
  search: 'Пошук',
  searchPlaceholder: 'Назва, тікер або адреса',
  sections: {
    crypto: { hint: 'Токени Solana', title: 'Крипта' },
    memes: { hint: 'Мем-монети Solana', title: 'Меми' },
    rwa: { hint: 'Золото, облігації, фонди', title: 'RWA' },
    stocks: { hint: 'Токенізовані акції', title: 'Акції' },
  },
  sell: 'Продати',
  stale: 'Показуємо останні збережені дані.',
  stats: 'Цифри',
  stockNote: 'Токенізована акція — не акція, а вимога до компанії-тримача. Недоступно у США.',
  stockTitle: (ticker) => `Токенізована акція ${ticker}`,
  tryAgain: 'Спробувати ще',
  typeMore: 'Введи щонайменше дві літери',
  unavailable: 'Дані ринку зараз недоступні.',
  volume24h: 'Обсяг за добу',
  weather: {
    calm: 'Ринок спокійний',
    cloudy: 'Ринок хмарний',
    rainy: 'Ринок дощовий',
    sunny: 'Ринок сьогодні сонячний',
  },
  weatherInfo:
    'Колір ринку — це те, як за добу змінилася вартість усього крипторинку, за даними CoinGecko: сонячний, спокійний, хмарний чи дощовий. Падіння — це погода, а не тривога.',
  weatherInfoTitle: 'Колір ринку',
  weatherQuiet: 'Ринок за добу',
}

export const MARKET_SCREEN_COPY: Record<SourceLanguage, MarketScreenCopy> = { en: EN, uk: UK }
