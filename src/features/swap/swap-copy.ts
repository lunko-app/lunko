import type { UiLanguage } from '@/i18n/language'

// The words of the swap screen (P-15 (1)(2), T-144). Public-swap wording comes from CLAIMS §8: an
// ordinary swap is never called private. Each money line says what happened and what to do (B-09).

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
  clearSearch: string
  searchPlaceholder: string
  popular: string
  enterAmount: string
  factPay: string
  factGet: string
  factAtLeast: string
  factFee: string
  feeLater: string
  factNetwork: string
  factRoute: string
  publicLine: string
  publicInfo: string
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
  done: string
  details: string
  signature: string
  viewExplorer: string
  declined: string
  noRoute: string
  expired: string
  notEnough: string
  failed: string
  failedOnChain: string
  unknown: string
  unavailable: string
  sameAsset: string
  riskAck: string
  riskTitle: string
  quoteFailed: string
  priceMoved: string
}

const EN: SwapCopy = {
  all: 'All',
  back: 'Back',
  buy: (symbol) => `Buy ${symbol}`,
  buyTitle: (symbol) => `Buy ${symbol}`,
  checkAgain: 'Check again',
  chooseAsset: 'Choose an asset',
  clearSearch: 'Clear search',
  connect: 'Connect wallet',
  declined: 'The swap was cancelled in the wallet. Nothing was taken.',
  details: 'Details',
  done: 'Done',
  doneGot: (amount) => `You got ≈ ${amount}`,
  doneTitle: 'Swap complete',
  enterAmount: 'Enter an amount to see what you get.',
  expired: 'The price went stale while the wallet was open. Nothing was taken — try again.',
  factAtLeast: 'At least',
  factFee: 'Network fee',
  factGet: 'You get ≈',
  factNetwork: 'Network',
  factPay: 'You pay',
  factRoute: 'Route',
  failed: 'The swap did not go through. Nothing was taken — you can try again.',
  failedOnChain: 'The network refused the swap. Only the network fee was taken.',
  feeLater: 'Shown before you sign',
  have: (amount) => `You have ${amount}`,
  notEnough: 'Not enough funds for this amount.',
  noRoute: 'There is no swap route for this pair right now. Try another amount or asset.',
  popular: 'Popular',
  priceMoved: 'The price changed. Check the new terms and press again.',
  practice: 'Swaps work with real money only. Practice money is on now.',
  publicInfo: 'Swaps run through DFlow as ordinary public Solana transactions.',
  publicInfoTitle: 'Public swap',
  publicLine: 'Swaps and purchases are public: who bought or swapped what is visible on the Solana network',
  quoteFailed: 'Could not get a price right now. Try again in a moment.',
  riskAck: 'I see the risk signals and still want to buy',
  riskTitle: 'Risk signals',
  sameAsset: 'Choose two different assets.',
  searchPlaceholder: 'Name, ticker or address',
  sell: (symbol) => `Sell ${symbol}`,
  sellTitle: (symbol) => `Sell ${symbol}`,
  signature: 'Signature',
  stageConfirming: 'Sent. Waiting for the network to confirm…',
  stagePending: 'Order placed. It completes in a few minutes; it cannot be cancelled.',
  stageQuoting: 'Preparing the swap…',
  stageSigning: 'Confirm the swap in your wallet…',
  stageSending: 'Sending to the network…',
  stockSteps: 'A stock purchase settles in two steps: the order first, then its execution. It cannot be cancelled.',
  swap: 'Swap',
  switchSides: 'Switch sides',
  title: 'Swap',
  unavailable: 'Swaps are not available right now. Try again a little later.',
  unknown: 'It is not known yet whether the swap went through. Don’t sign again — check a little later.',
  viewExplorer: 'View in Solana Explorer',
  youGet: 'You get',
  youPay: 'You pay',
}

const UK: SwapCopy = {
  all: 'Усе',
  back: 'Назад',
  buy: (symbol) => `Купити ${symbol}`,
  buyTitle: (symbol) => `Купити ${symbol}`,
  checkAgain: 'Перевірити ще раз',
  chooseAsset: 'Обрати актив',
  clearSearch: 'Очистити пошук',
  connect: 'Підключити гаманець',
  declined: 'Обмін скасовано в гаманці. Нічого не списано.',
  details: 'Деталі',
  done: 'Готово',
  doneGot: (amount) => `Отримано ≈ ${amount}`,
  doneTitle: 'Обмін виконано',
  enterAmount: 'Введи суму — покажемо, скільки отримаєш.',
  expired: 'Ціна застаріла, поки був відкритий гаманець. Нічого не списано — спробуй ще раз.',
  factAtLeast: 'Щонайменше',
  factFee: 'Комісія мережі',
  factGet: 'Отримаєш ≈',
  factNetwork: 'Мережа',
  factPay: 'Віддаєш',
  factRoute: 'Маршрут',
  failed: 'Обмін не відбувся. Нічого не списано — можна спробувати ще раз.',
  failedOnChain: 'Мережа відхилила обмін. Списано лише комісію мережі.',
  feeLater: 'Покажемо до підпису',
  have: (amount) => `Є ${amount}`,
  notEnough: 'Недостатньо коштів для цієї суми.',
  noRoute: 'Для цієї пари зараз немає маршруту обміну. Спробуй іншу суму чи актив.',
  popular: 'Популярне',
  priceMoved: 'Ціна змінилася. Перевір нові умови й натисни ще раз.',
  practice: 'Обмін працює лише зі справжніми грошима. Зараз увімкнено тренувальні.',
  publicInfo: 'Обмін через DFlow — звичайна публічна операція в мережі Solana.',
  publicInfoTitle: 'Публічний обмін',
  publicLine: 'Обмін і покупки публічні: хто що купив чи обміняв, видно в мережі Solana',
  quoteFailed: 'Не вдалося отримати ціну. Спробуй ще раз за хвилину.',
  riskAck: 'Я бачу сигнали ризику й усе одно хочу купити',
  riskTitle: 'Сигнали ризику',
  sameAsset: 'Обери два різні активи.',
  searchPlaceholder: 'Назва, тікер або адреса',
  sell: (symbol) => `Продати ${symbol}`,
  sellTitle: (symbol) => `Продати ${symbol}`,
  signature: 'Підпис',
  stageConfirming: 'Надіслано. Чекаю підтвердження мережі…',
  stagePending: 'Замовлення прийнято. Воно виконається за кілька хвилин; скасувати його не можна.',
  stageQuoting: 'Готую обмін…',
  stageSigning: 'Підтверди обмін у гаманці…',
  stageSending: 'Надсилаю в мережу…',
  stockSteps: 'Купівля акції — у два кроки: спершу замовлення, потім виконання. Скасувати його не можна.',
  swap: 'Обміняти',
  switchSides: 'Поміняти місцями',
  title: 'Обмін',
  unavailable: 'Обмін зараз недоступний. Спробуй трохи згодом.',
  unknown: 'Ще невідомо, чи пройшов обмін. Не підписуй удруге — перевір трохи згодом.',
  viewExplorer: 'Переглянути в Solana Explorer',
  youGet: 'Отримаєш',
  youPay: 'Віддаєш',
}

export const SWAP_COPY: Record<UiLanguage, SwapCopy> = { en: EN, uk: UK }
