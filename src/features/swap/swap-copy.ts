import type { SourceLanguage } from '@/i18n/language'

// The words of the swap screen. Public-swap wording is fixed: an
// ordinary swap is never called private. Each money line says what happened and what to do.

export interface SwapCopy {
  title: string
  buyTitle: (symbol: string) => string
  sellTitle: (symbol: string) => string
  back: string
  youPay: string
  youGet: string
  have: (amount: string) => string
  all: string
  switchSides: string
  chooseAsset: string
  checkAgain: string
  checkFailed: string
  clearSearch: string
  searchPlaceholder: string
  popular: string
  factAtLeast: string
  factFee: string
  feeLater: string
  feeChecking: string
  factNewAccount: string
  /** The amount is the network's, from the simulation of this swap: the copy never names a figure. */
  newAccountInfo: (amount: string) => string
  factNetwork: string
  factRoute: string
  /** The slippage limit the order carries, as a percent; the swap does not happen past it. */
  factSlippage: string
  slippageInfo: string
  /** How much this trade itself moves the pool's price, as a percent. */
  factImpact: string
  impactInfo: string
  publicLine: string
  /** The short line with the order's facts; the full sentence waits under (i). */
  publicShort: string
  publicInfoTitle: string
  connect: string
  buy: (symbol: string) => string
  sell: (symbol: string) => string
  swap: string
  practice: string
  stockSteps: string
  stageQuoting: string
  stageSigning: string
  stageSending: string
  stageConfirming: string
  stagePending: string
  doneTitle: string
  doneGot: (amount: string) => string
  doneGotAbout: (amount: string) => string
  closedNeutral: string
  myFunds: string
  done: string
  details: string
  signature: string
  viewExplorer: string
  declined: string
  noRoute: string
  /** Lunko Edge refused a stock order from where the person is: what happened, and that prices stay. */
  stocksUnavailableHere: string
  /** The review row for a stock order the server let through: it is available where the person is. */
  expired: string
  notEnough: string
  notEnoughFee: string
  mismatch: string
  wouldFail: string
  failed: string
  failedOnChain: string
  unknown: string
  unavailable: string
  sameAsset: string
  riskAck: string
  riskAckUnknown: string
  riskTitle: string
  riskChecking: string
  riskUnknown: string
  quoteFailed: string
  /** A share chip: "25 %". */
  percent: (n: number) => string
  /** The SOL kept for fees, under (i) beside the balance. */
  reserveBody: (amount: string) => string
  reserveTitle: string
  /** What a screen reader says for a share chip. */
  shareLabel: (n: number) => string
  /** The «≈» figure's sheet: an estimate in the person's currency, with its time and source. */
  fiatBody: string
  fiatTitle: string
  termsChanged: string
}

const EN: SwapCopy = {
  all: 'All',
  back: 'Back',
  buy: (symbol) => `Buy ${symbol}`,
  buyTitle: (symbol) => `Buy ${symbol}`,
  checkAgain: 'Check again',
  checkFailed: 'Could not check the swap, so the wallet was not opened. Try again in a moment.',
  chooseAsset: 'Choose an asset',
  clearSearch: 'Clear search',
  connect: 'Connect wallet',
  declined: 'The swap was cancelled in the wallet. Nothing was taken.',
  details: 'Details',
  done: 'Done',
  closedNeutral: 'The order is closed. Check My money.',
  doneGot: (amount) => `You got ${amount}`,
  doneGotAbout: (amount) => `You got ≈ ${amount}`,
  doneTitle: 'Swap complete',
  expired: 'The price went stale while the wallet was open. Nothing was taken — try again.',
  factAtLeast: 'At least',
  factFee: 'Network fee',
  factImpact: 'Price impact',
  factNetwork: 'Network',
  factNewAccount: 'New token account',
  factRoute: 'Route',
  factSlippage: 'Slippage limit',
  failed: 'The swap did not go through. Nothing was taken — you can try again.',
  failedOnChain: 'The network refused the swap. Only the network fee was taken.',
  feeChecking: 'Checking…',
  feeLater: 'Shown before you sign',
  have: (amount) => `You have ${amount}`,
  impactInfo: 'How much this trade itself moves the price in the pool.',
  mismatch:
    'The transaction does not match the terms shown, so the wallet was not opened. Try later or choose another asset.',
  myFunds: 'My money',
  newAccountInfo: (amount) =>
    `Your first purchase of a token opens an account for it on the network — the network takes ${amount} for it, once.`,
  notEnough: 'Not enough funds for this amount.',
  notEnoughFee: 'Not enough funds for this swap together with the network fee.',
  noRoute: 'There is no swap route for this pair right now. Try another amount or asset.',
  popular: 'Popular',
  practice: 'Swaps work with real money only.',
  publicInfoTitle: 'Public swap',
  publicLine: 'Swaps and purchases are public: who bought or swapped what is visible on the Solana network',
  publicShort: 'Swaps are visible on the Solana network',
  quoteFailed: 'Could not get a price right now. Try again in a moment.',
  riskAck: 'I see the risk signals and still want to buy',
  riskAckUnknown: 'The risk signals weren’t checked, and I still want to buy',
  riskChecking: 'Checking the risk signals…',
  riskTitle: 'Risk signals',
  riskUnknown: 'Couldn’t check the risk signals',
  sameAsset: 'Choose two different assets.',
  searchPlaceholder: 'Name, ticker or address',
  sell: (symbol) => `Sell ${symbol}`,
  sellTitle: (symbol) => `Sell ${symbol}`,
  signature: 'Signature',
  slippageInfo:
    'How far the price may move from the one shown while the swap runs. Past this limit the swap does not happen.',
  stageConfirming: 'Sent. Waiting for the network to confirm…',
  stagePending: 'Order placed. It completes in a few minutes; it cannot be cancelled.',
  stageQuoting: 'Preparing the swap…',
  stageSigning: 'Confirm the swap in your wallet…',
  stageSending: 'Sending to the network…',
  stockSteps:
    'A tokenized stock purchase settles in two steps: the order first, then its execution. It cannot be cancelled.',
  stocksUnavailableHere: 'Buying and selling stocks isn’t available where you are. Prices stay open.',
  swap: 'Swap',
  switchSides: 'Switch sides',
  percent: (n) => `${n}%`,
  reserveBody: (amount) => `${amount} stays for the network fee.`,
  reserveTitle: 'Why not the whole balance',
  shareLabel: (n) => `${n}% of the balance`,
  fiatBody: 'An estimate at the market price, not the amount of the swap.',
  fiatTitle: 'Estimated amount',
  termsChanged: 'The terms changed. Check the new figures and press again.',
  title: 'Swap',
  unavailable: 'Swaps are not available right now. Try again a little later.',
  unknown: 'It is not known yet whether the swap went through. Don’t sign again — check a little later.',
  viewExplorer: 'View in Solana Explorer',
  wouldFail: 'The network would refuse this swap, so the wallet was not opened. Try another amount.',
  youGet: 'You get',
  youPay: 'You pay',
}

const UK: SwapCopy = {
  all: 'Усе',
  back: 'Назад',
  buy: (symbol) => `Купити ${symbol}`,
  buyTitle: (symbol) => `Купити ${symbol}`,
  checkAgain: 'Перевірити ще раз',
  checkFailed: 'Не вдалося перевірити обмін, тож гаманець не відкрито. Спробуй ще раз за хвилину.',
  chooseAsset: 'Обрати актив',
  clearSearch: 'Очистити пошук',
  connect: 'Підключити гаманець',
  declined: 'Обмін скасовано в гаманці. Нічого не списано.',
  details: 'Деталі',
  done: 'Готово',
  closedNeutral: 'Замовлення закрито. Перевір «Мої кошти».',
  doneGot: (amount) => `Отримано ${amount}`,
  doneGotAbout: (amount) => `Отримано ≈ ${amount}`,
  doneTitle: 'Обмін виконано',
  expired: 'Ціна застаріла, поки був відкритий гаманець. Нічого не списано — спробуй ще раз.',
  factAtLeast: 'Щонайменше',
  factFee: 'Комісія мережі',
  factImpact: 'Вплив на ціну',
  factNetwork: 'Мережа',
  factNewAccount: 'Новий рахунок токена',
  factRoute: 'Маршрут',
  factSlippage: 'Межа проковзування',
  failed: 'Обмін не відбувся. Нічого не списано — можна спробувати ще раз.',
  failedOnChain: 'Мережа відхилила обмін. Списано лише комісію мережі.',
  feeChecking: 'Перевіряю…',
  feeLater: 'Покажемо до підпису',
  have: (amount) => `Маєш ${amount}`,
  impactInfo: 'На скільки сама ця угода зсуває ціну в пулі.',
  mismatch:
    'Транзакція не збігається з показаними умовами, тож гаманець не відкрито. Спробуй пізніше або обери інший актив.',
  myFunds: 'Мої кошти',
  newAccountInfo: (amount) =>
    `Перша покупка токена відкриває для нього рахунок у мережі — мережа бере за це ${amount}, один раз.`,
  notEnough: 'Недостатньо коштів для цієї суми.',
  notEnoughFee: 'Не вистачає коштів на цей обмін разом із комісією мережі.',
  noRoute: 'Для цієї пари зараз немає маршруту обміну. Спробуй іншу суму чи актив.',
  popular: 'Популярне',
  practice: 'Обмін — лише зі справжніми грошима.',
  publicInfoTitle: 'Публічний обмін',
  publicLine: 'Обмін і покупки публічні: хто що купив чи обміняв, видно в мережі Solana',
  publicShort: 'Обмін видно в мережі Solana',
  quoteFailed: 'Не вдалося отримати ціну. Спробуй ще раз за хвилину.',
  riskAck: 'Я бачу сигнали ризику й усе одно хочу купити',
  riskAckUnknown: 'Сигнали ризику не перевірено, і я все одно хочу купити',
  riskChecking: 'Перевіряю сигнали ризику…',
  riskTitle: 'Сигнали ризику',
  riskUnknown: 'Не вдалося перевірити сигнали ризику',
  sameAsset: 'Обери два різні активи.',
  searchPlaceholder: 'Назва, тікер або адреса',
  sell: (symbol) => `Продати ${symbol}`,
  sellTitle: (symbol) => `Продати ${symbol}`,
  signature: 'Підпис',
  slippageInfo:
    'Наскільки ціна може відійти від показаної, поки обмін виконується. За цією межею обмін не відбувається.',
  stageConfirming: 'Надіслано. Чекаю підтвердження мережі…',
  stagePending: 'Замовлення прийнято. Воно виконається за кілька хвилин; скасувати його не можна.',
  stageQuoting: 'Готую обмін…',
  stageSigning: 'Підтверди обмін у гаманці…',
  stageSending: 'Надсилаю в мережу…',
  stockSteps: 'Купівля токенізованої акції — у два кроки: спершу замовлення, потім виконання. Скасувати його не можна.',
  stocksUnavailableHere: 'Купівля й продаж акцій недоступні там, де ти зараз. Ціни лишаються відкритими.',
  swap: 'Обміняти',
  switchSides: 'Поміняти місцями',
  percent: (n) => `${n} %`,
  reserveBody: (amount) => `${amount} лишається на комісію мережі.`,
  reserveTitle: 'Чому не весь баланс',
  shareLabel: (n) => `${n} % балансу`,
  fiatBody: 'Орієнтовно, за ринковою ціною — не сума обміну.',
  fiatTitle: 'Орієнтовна сума',
  termsChanged: 'Умови змінилися. Перевір нові цифри й натисни ще раз.',
  title: 'Обмін',
  unavailable: 'Обмін зараз недоступний. Спробуй трохи згодом.',
  unknown: 'Ще невідомо, чи пройшов обмін. Не підписуй удруге — перевір трохи згодом.',
  viewExplorer: 'Переглянути в Solana Explorer',
  wouldFail: 'Мережа відхилила б цей обмін, тож гаманець не відкрито. Спробуй іншу суму.',
  youGet: 'Отримаєш',
  youPay: 'Віддаєш',
}

export const SWAP_COPY: Record<SourceLanguage, SwapCopy> = { en: EN, uk: UK }
