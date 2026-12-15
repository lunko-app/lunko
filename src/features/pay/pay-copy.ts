import { decimalMark, groupMark } from '@/i18n/format'
import type { SourceLanguage, UiLanguage } from '@/i18n/language'

// The words of money cards in a chat: the Verified Request, the practice payment request and the
// receipt. Error
// sentences say what happened and what to do; the technical reason stays in the device log.

/** The sentences of the checks before paying. */
export interface CheckWords {
  expired: string
  proof: (name: string) => string
  bound: (name: string) => string
  /** This phone paid the @name at another address before: the pair it remembers no longer matches. */
  changed: (name: string) => string
  unchecked: (name: string) => string
  /** The name could not be checked because the phone could not reach the network. */
  offline: (name: string) => string
  skr: (skr: string) => string
  lookalike: string
  first: (name: string) => string
}

/** The sentences when paying fails or a shortfall stops it. */
export interface ProblemWords {
  feeShortfall: string
  shortfall: (currency: string, has: string, needs: string) => string
  unsupportedToken: string
  /** The node answered for another network than the one on screen (its first block differs): nothing was signed. */
  wrongNetwork: string
  unchecked: string
  declined: string
  notAllowed: string
  noWallet: string
  /** The wallet never opened the connection, so no payment reached it. */
  noConnection: string
  notSent: (nothingPaid: string) => string
  timedOut: (nothingPaid: string) => string
  closed: (nothingPaid: string) => string
  failed: (tail: string) => string
  nothingPaid: string
  checkInternet: string
  /** The wallet sent the payment and the app could not check it yet: never "pay again". */
  checkLater: string
}

export interface PayCopy {
  verifiedRequest: string
  paymentRequest: string
  receipt: string
  practiceShort: string
  /** Under the card's (i): the amount line names practice money only. */
  practiceValue: string
  network: string
  networkFee: string
  amount: string
  to: string
  from: string
  yourAddress: string
  addressOf: (name: string) => string
  token: string
  signature: string
  feeBeforeApprove: string
  toName: (name: string) => string
  verifiedBody: (name: string) => string
  receiptBody: string
  viewInExplorer: string
  requestDetails: string
  receiptDetails: string
  checking: string
  stage: { signing: string; checking: string; confirming: string; sendingReceipt: string }
  paid: string
  /** Under the (i) beside "Switch to real money" on a request in real money. */
  wrongNetworkReal: string
  simulationFailed: string
  quoteFailed: string
  notAccepted: string
  notConfirmedYet: string
  /** The wallet returned a signature, but the payment can no longer reach the network. */
  notLanded: string
  earlierUnchecked: string
  openAccount: (currency: string, name: string, sol: string) => string
  knowRecipient: (name: string) => string
  walletShows: string
  /** Under the facts of the review. */
  noUndo: string
  connectToPay: string
  connectWallet: string
  pay: (amount: string) => string
  checkAgain: string
  tryAgain: string
  you: string
  confirmed: string
  confirmedAt: (time: string) => string
  /** An incoming receipt held against the request it answers: the line under the amount. */
  receiptMatches: string
  receiptNotForRequest: string
  receiptAmountOff: string
  receiptOtherPayer: (name: string) => string
  receiptPayerUnchecked: string
  receiptNoRequest: string
  /** What the check holds the receipt against, under the receipt's (i). */
  receiptChecksInfo: string
  readingReceipt: string
  receiptFailed: string
  /** The network has not shown the payment for the whole time a receipt looks for it. */
  receiptNotFound: string
  notLunko: string
  connectClosed: string
  connectTimedOut: string
  connectFailed: string
  /** The wallet refused the network the app asked for. The name of the network waits under the (i). */
  connectOtherNetwork: string
  /** In Practice money a failed connection most often means the wallet is set to its main network. */
  connectCheckNetwork: string
  /** Under the (i) of a refused network in real money: how to set the wallet back. */
  realNetworkSteps: string
  checks: CheckWords
  problems: ProblemWords
  /** Sending money to a person in a chat. */
  send: SendWords
}

export interface SendWords {
  title: string
  details: string
  body: (name: string) => string
  knowRecipient: (name: string) => string
  button: (amount: string) => string
  connectToSend: string
  askBody: (name: string) => string
  ask: string
  asked: (name: string) => string
  amountHint: string
  amountInvalid: string
  next: string
  changeAmount: string
}

const EN: PayCopy = {
  addressOf: (name) => `${name}'s address`,
  amount: 'Amount',
  checkAgain: 'Check again',
  checking: 'Checking the request…',
  checks: {
    bound: (name) => `This address does not belong to ${name}.`,
    changed: (name) => `${name}’s address changed since your last payment. Check it with them before paying.`,
    expired: 'This request has expired.',
    first: (name) => `You have not sent money to ${name} before.`,
    lookalike: 'This address looks like another one in your history.',
    proof: (name) => `This request is not signed by ${name}.`,
    skr: (skr) => `The name ${skr} changed owner.`,
    offline: (name) =>
      `No internet, so the address of ${name} could not be checked. Check your connection and try again.`,
    unchecked: (name) => `Could not check that this address belongs to ${name}. Try again in a moment.`,
  },
  confirmed: 'Confirmed',
  confirmedAt: (time) => `Confirmed · ${time}`,
  connectClosed: 'The wallet closed before it connected. Try again when you are ready.',
  connectFailed: 'The wallet did not connect. Open your wallet app and try again.',
  connectTimedOut: 'The wallet did not answer in time. Try again.',
  connectOtherNetwork: 'Your wallet is set to another network. Switch the network in your wallet and try again.',
  connectCheckNetwork: 'The wallet did not connect. Check the network in your wallet and try again.',
  realNetworkSteps:
    'Real money runs on the main Solana network. Open your wallet’s settings, find the network and choose its main network.',
  connectToPay: 'Connect a wallet to pay. Your wallet shows the payment for you to approve.',
  connectWallet: 'Connect wallet',
  earlierUnchecked: 'The app could not check the earlier payment yet. Check again in a minute.',
  feeBeforeApprove: 'Shown before you approve',
  from: 'From',
  knowRecipient: (name) => `I know ${name} and expect this request`,
  network: 'Network',
  networkFee: 'Network fee',
  notAccepted: 'The network did not accept this payment.',
  notConfirmedYet: 'The network has not confirmed the payment yet. Check again in a minute.',
  notLanded: 'The payment did not go through. Nothing was paid, so you can try again.',
  notLunko: 'This is not a LUNKO payment, so there is no receipt to show.',
  openAccount: (currency, name, sol) =>
    `${name} has no ${currency} yet, so the first transfer adds ${sol} SOL, a one-time network fee.`,
  paid: 'Paid · the receipt is in the chat',
  pay: (amount) => `Pay ${amount}`,
  paymentRequest: 'Payment request',
  practiceShort: 'Practice money',
  practiceValue: 'Practice money has no real value.',
  problems: {
    checkInternet: ' Check the internet connection.',
    checkLater: 'The wallet sent the payment, but the app could not check it yet. Check again in a minute.',
    closed: (nothingPaid) => `The wallet closed before the payment went through.${nothingPaid}`,
    declined: 'You declined the payment in your wallet. Nothing was sent.',
    failed: (tail) => `The payment did not go through.${tail}`,
    feeShortfall: 'Not enough SOL for the network fee. Add a little SOL and try again.',
    noConnection: 'The wallet did not connect. Nothing was sent, so you can try again.',
    noWallet: 'No wallet on this phone can approve the payment.',
    notAllowed: 'The wallet did not allow the connection. Nothing was sent.',
    notSent: (nothingPaid) => `The wallet could not send the payment.${nothingPaid}`,
    nothingPaid: ' Nothing was paid, so you can try again.',
    shortfall: (currency, has, needs) => `Not enough ${currency}: you have ${has}, this payment needs ${needs}.`,
    timedOut: (nothingPaid) => `The wallet did not answer in time.${nothingPaid}`,
    unchecked:
      'The app could not check whether the payment went through. Check the internet connection before paying again.',
    unsupportedToken: 'This app cannot pay in this token.',
    wrongNetwork: 'LUNKO reached the wrong network, so nothing was sent. Try again in a minute.',
  },
  quoteFailed: 'The app could not prepare the payment. Check the internet connection and try again.',
  readingReceipt: 'Reading the payment from the network…',
  receipt: 'Receipt',
  receiptAmountOff: 'The amount or token differs from your request',
  receiptBody: 'The receipt is read from the network on every phone, not taken from the message.',
  receiptChecksInfo:
    'An incoming receipt is held against your request: the paying wallet, the amount and token, and the payment mark that only a payment for this request carries.',
  receiptDetails: 'Receipt details',
  receiptFailed: 'The receipt did not load. Check your internet connection and try again.',
  receiptNotForRequest: 'This transfer is not for your request',
  receiptNoRequest: 'Your request is no longer in this chat, so the receipt was not checked against it',
  receiptMatches: 'Matches your request',
  receiptNotFound: 'The network has not shown this payment yet.',
  receiptPayerUnchecked: 'Matches your request; the payer’s wallet was not checked',
  receiptOtherPayer: (name) => `Paid from a wallet not linked to ${name}`,
  requestDetails: 'Request details',
  signature: 'Signature',
  simulationFailed: 'The network says this payment would not go through right now. Try again in a minute.',
  stage: {
    checking: 'Checking whether the payment went through…',
    confirming: 'Sent. Waiting for the network to confirm…',
    sendingReceipt: 'Confirmed. Sending the receipt…',
    signing: 'Approve in your wallet within a minute…',
  },
  to: 'To',
  toName: (name) => `To ${name}`,
  token: 'Token',
  tryAgain: 'Try again',
  verifiedBody: (name) => `${name}'s wallet signed this request, and LUNKO checks that the address belongs to ${name}.`,
  verifiedRequest: 'Verified Request',
  viewInExplorer: 'View in Solana Explorer',
  walletShows: 'Your wallet shows the payment for you to approve.',
  noUndo: "Once you approve, it can't be canceled.",
  wrongNetworkReal: 'This request is in real money.',
  you: 'You',
  yourAddress: 'Your address',
  send: {
    amountHint: 'Amount',
    amountInvalid: 'Enter an amount, like 5 or 0.5.',
    ask: 'Ask for the address',
    askBody: (name) => `To send money, you need ${name}'s wallet address. We will ask for it in this chat.`,
    asked: (name) => `Asked. Once ${name} shares the address, you can send.`,
    body: (name) =>
      `LUNKO checks that the address belongs to ${name}: it came from this chat and is linked to ${name} by a wallet signature.`,
    button: (amount) => `Send ${amount}`,
    changeAmount: 'Change the amount',
    connectToSend: 'Connect a wallet to send. Your wallet shows the payment for you to approve.',
    details: 'Transfer details',
    knowRecipient: (name) => `I know ${name} and mean to send this money`,
    next: 'Next',
    title: 'Send money',
  },
}

const UK: PayCopy = {
  addressOf: (name) => `Адреса ${name}`,
  amount: 'Сума',
  checkAgain: 'Перевірити ще раз',
  checking: 'Перевіряю запит…',
  checks: {
    bound: (name) => `Ця адреса не належить ${name}.`,
    changed: (name) => `Адреса ${name} змінилася з часу твоєї останньої оплати. Звір її з людиною перед оплатою.`,
    expired: 'Строк цього запиту минув.',
    first: (name) => `Це перший переказ для ${name}.`,
    lookalike: 'Ця адреса схожа на іншу з твоєї історії.',
    proof: (name) => `Цей запит не підписано гаманцем ${name}.`,
    skr: (skr) => `Ім'я ${skr} змінило власника.`,
    offline: (name) => `Немає інтернету, тож адресу ${name} не перевірено. Перевір з’єднання й спробуй ще раз.`,
    unchecked: (name) => `Не вдалося перевірити, що адреса належить ${name}. Спробуй ще раз за хвилину.`,
  },
  confirmed: 'Підтверджено',
  confirmedAt: (time) => `Підтверджено · ${time}`,
  connectClosed: 'Гаманець закрився до підключення. Спробуй ще раз, коли буде зручно.',
  connectFailed: 'Гаманець не підключився. Відкрий застосунок гаманця й спробуй ще раз.',
  connectTimedOut: 'Гаманець не відповів вчасно. Спробуй ще раз.',
  connectOtherNetwork: 'Гаманець працює з іншою мережею. Перемкни мережу в гаманці й спробуй ще раз.',
  connectCheckNetwork: 'Гаманець не підключився. Перевір мережу в гаманці й спробуй ще раз.',
  realNetworkSteps:
    'Справжні гроші працюють в основній мережі Solana. Відкрий налаштування гаманця, знайди мережу й обери основну.',
  connectToPay: 'Підключи гаманець, щоб оплатити. Гаманець покаже оплату — підтвердиш там.',
  connectWallet: 'Підключити гаманець',
  earlierUnchecked: 'Поки не вдалося перевірити попередню оплату. Перевір ще раз за хвилину.',
  feeBeforeApprove: 'Покажемо до підтвердження',
  from: 'Від',
  knowRecipient: (name) => `Я знаю ${name} і чекаю на цей запит`,
  network: 'Мережа',
  networkFee: 'Комісія мережі',
  notAccepted: 'Мережа не прийняла цю оплату.',
  notConfirmedYet: 'Мережа ще не підтвердила оплату. Перевір ще раз за хвилину.',
  notLanded: 'Оплата не пройшла. Нічого не сплачено — можна спробувати ще раз.',
  notLunko: 'Це не оплата LUNKO, тож квитанції немає.',
  openAccount: (currency, name, sol) =>
    `У ${name} ще немає ${currency}, тож перший переказ додає ${sol} SOL — разова плата мережі.`,
  paid: 'Оплачено · квитанція в чаті',
  pay: (amount) => `Оплатити ${amount}`,
  paymentRequest: 'Запит на оплату',
  practiceShort: 'Тренувальні гроші',
  practiceValue: 'Тренувальні гроші не мають справжньої вартості.',
  problems: {
    checkInternet: ' Перевір інтернет.',
    checkLater: 'Гаманець надіслав оплату, але застосунок ще не зміг її перевірити. Перевір ще раз за хвилину.',
    closed: (nothingPaid) => `Гаманець закрився до того, як оплата пройшла.${nothingPaid}`,
    declined: 'Оплату відхилено в гаманці. Нічого не надіслано.',
    failed: (tail) => `Оплата не пройшла.${tail}`,
    feeShortfall: 'Не вистачає SOL на комісію мережі. Додай трохи SOL і спробуй ще раз.',
    noConnection: 'Гаманець не підключився. Нічого не надіслано — можна спробувати ще раз.',
    noWallet: 'На цьому телефоні немає гаманця, який може підтвердити оплату.',
    notAllowed: 'Гаманець не дозволив підключення. Нічого не надіслано.',
    notSent: (nothingPaid) => `Гаманець не зміг надіслати оплату.${nothingPaid}`,
    nothingPaid: ' Нічого не сплачено — можна спробувати ще раз.',
    shortfall: (currency, has, needs) => `Не вистачає ${currency}: є ${has}, потрібно ${needs}.`,
    timedOut: (nothingPaid) => `Гаманець не відповів вчасно.${nothingPaid}`,
    unchecked: 'Не вдалося перевірити, чи пройшла оплата. Перевір інтернет, перш ніж платити знову.',
    unsupportedToken: 'Застосунок не може платити цим токеном.',
    wrongNetwork: 'LUNKO потрапив не в ту мережу, тож нічого не надіслано. Спробуй ще раз за хвилину.',
  },
  quoteFailed: 'Не вдалося підготувати оплату. Перевір інтернет і спробуй ще раз.',
  readingReceipt: 'Читаю оплату з мережі…',
  receipt: 'Квитанція',
  receiptAmountOff: 'Сума чи токен не такі, як у запиті',
  receiptBody: 'Квитанцію кожен телефон читає з мережі, а не з повідомлення.',
  receiptChecksInfo:
    'Вхідну квитанцію звіряємо з твоїм запитом: гаманець платника, суму й токен, а також позначку платежу, яку несе лише оплата цього запиту.',
  receiptDetails: 'Деталі квитанції',
  receiptFailed: 'Квитанція не завантажилась. Перевір інтернет і спробуй ще раз.',
  receiptNotForRequest: 'Цей переказ не за твій запит',
  receiptNoRequest: 'Твого запиту в цьому чаті вже немає — квитанцію не звірено',
  receiptMatches: 'Збігається з твоїм запитом',
  receiptNotFound: 'Мережа поки не показує цю оплату.',
  receiptPayerUnchecked: 'Збігається з запитом; гаманець платника не звірено',
  receiptOtherPayer: (name) => `Оплачено з гаманця, не прив’язаного до ${name}`,
  requestDetails: 'Деталі запиту',
  signature: 'Підпис',
  simulationFailed: 'Мережа каже, що зараз ця оплата не пройде. Спробуй за хвилину.',
  stage: {
    checking: 'Перевіряю, чи пройшла оплата…',
    confirming: 'Надіслано. Чекаю підтвердження мережі…',
    sendingReceipt: 'Підтверджено. Надсилаю квитанцію…',
    signing: 'Підтверди в гаманці протягом хвилини…',
  },
  to: 'Кому',
  toName: (name) => `Кому: ${name}`,
  token: 'Токен',
  tryAgain: 'Спробувати ще',
  verifiedBody: (name) => `Гаманець ${name} підписав цей запит, а LUNKO перевіряє, що адреса належить ${name}.`,
  verifiedRequest: 'Перевірений запит',
  viewInExplorer: 'Відкрити в Solana Explorer',
  walletShows: 'Гаманець покаже оплату — підтвердиш там.',
  noUndo: 'Скасувати після підпису не можна.',
  wrongNetworkReal: 'Цей запит — у справжніх грошах.',
  you: 'Ти',
  yourAddress: 'Твоя адреса',
  send: {
    amountHint: 'Сума',
    amountInvalid: 'Введи суму, наприклад 5 або 0,5.',
    ask: 'Попросити адресу',
    askBody: (name) => `Щоб надіслати гроші, потрібна адреса гаманця ${name}. Попросимо її в цьому чаті.`,
    asked: (name) => `Попросили. Щойно ${name} поділиться адресою, зможеш надіслати.`,
    body: (name) =>
      `LUNKO перевіряє, що адреса належить ${name}: вона прийшла з цього чату й прив’язана до ${name} підписом гаманця.`,
    button: (amount) => `Надіслати ${amount}`,
    changeAmount: 'Змінити суму',
    connectToSend: 'Підключи гаманець, щоб надіслати. Гаманець покаже переказ — підтвердиш там.',
    details: 'Деталі переказу',
    knowRecipient: (name) => `Я знаю ${name} і хочу надіслати ці гроші`,
    next: 'Далі',
    title: 'Надіслати гроші',
  },
}

export const PAY_COPY: Record<SourceLanguage, PayCopy> = { en: EN, uk: UK }

/** A token amount as the reader writes it: "0.001" or "0,001", thousands grouped. */
export function formatTokenAmount(amount: string, lang: UiLanguage): string {
  const [whole = '0', fraction] = amount.split('.')
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, groupMark(lang, ' '))
  if (!fraction) return grouped
  return `${grouped}${decimalMark(lang)}${fraction}`
}
