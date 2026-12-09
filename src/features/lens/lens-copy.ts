import type { SourceLanguage } from '@/i18n/language'

// The words of the Lens (GLOSSARY «Лінза»). An error says what happened and what to do (B-09).

export interface LensCopy {
  title: string
  placeholder: string
  clear: string
  scanQr: string
  hint: string
  thinking: string
  offlineTitle: string
  offlineBody: string
  failedTitle: string
  failedBody: string
  tryAgain: string
  poolTitle: string
  poolBody: string
  tickerTitle: (symbol: string) => string
  tickerBody: string
  nothingTitle: string
  nothingBody: string
  emptyTitle: string
  emptyBody: string
  notTokenTitle: string
  notTokenBody: string
  tokenOf: (index: number, count: number) => string
  nextToken: string
  sendToMia: string
  camera: { needed: string; allow: string; openSettings: string; notNow: string; hint: string; close: string }
}

const EN: LensCopy = {
  camera: {
    allow: 'Allow camera',
    close: 'Close the camera',
    hint: 'Point the camera at a QR code',
    needed: 'LUNKO needs the camera to read a QR code.',
    notNow: 'Not now',
    openSettings: 'Open settings',
  },
  clear: 'Clear',
  emptyBody: 'Check the address and paste it again.',
  emptyTitle: 'Nothing is at this address',
  failedBody: 'Try again in a minute.',
  failedTitle: 'Could not check the address',
  hint: 'Seen a token in Telegram, X or any app? Share it to LUNKO, paste its address here or scan its QR code.',
  nextToken: 'Next token',
  notTokenBody: "Paste the token's contract address.",
  notTokenTitle: 'This address is not a token',
  nothingBody: "Paste the token's contract address.",
  nothingTitle: 'Nothing found',
  offlineBody: 'Check your connection and try again.',
  offlineTitle: 'No internet',
  placeholder: 'Paste a token address or a link',
  poolBody: "A pool page carries the pool's address, not the token's. Paste the token's contract address.",
  poolTitle: 'This link is a trading pool',
  scanQr: 'Scan a QR code',
  sendToMia: 'Send to Mia',
  thinking: 'Lunko is thinking…',
  tickerBody: 'Paste the contract address to open the right one.',
  tickerTitle: (symbol) => `Many tokens are called $${symbol}`,
  title: 'Lens',
  tokenOf: (index, count) => `Token ${index} of ${count}`,
  tryAgain: 'Try again',
}

const UK: LensCopy = {
  camera: {
    allow: 'Дозволити камеру',
    close: 'Закрити камеру',
    hint: 'Наведи камеру на QR-код',
    needed: 'Щоб прочитати QR, LUNKO потрібна камера.',
    notNow: 'Не зараз',
    openSettings: 'Відкрити налаштування',
  },
  clear: 'Очистити',
  emptyBody: 'Перевір адресу й встав її ще раз.',
  emptyTitle: 'За цією адресою нічого немає',
  failedBody: 'Спробуй ще раз за хвилину.',
  failedTitle: 'Не вдалося перевірити адресу',
  hint: 'Бачиш токен у Telegram, X чи іншому застосунку? Поділися ним із LUNKO, встав сюди його адресу або скануй QR.',
  nextToken: 'Наступний токен',
  notTokenBody: 'Встав адресу контракту токена.',
  notTokenTitle: 'Ця адреса — не токен',
  nothingBody: 'Встав адресу контракту токена.',
  nothingTitle: 'Нічого не знайдено',
  offlineBody: 'Перевір з’єднання й спробуй ще раз.',
  offlineTitle: 'Немає інтернету',
  placeholder: 'Встав адресу токена або посилання',
  poolBody: 'Сторінка пулу містить адресу пулу, а не токена. Встав адресу контракту токена.',
  poolTitle: 'Це посилання на пул',
  scanQr: 'Сканувати QR',
  sendToMia: 'Надіслати Mia',
  thinking: 'Lunko думає…',
  tickerBody: 'Встав адресу контракту, щоб відкрити потрібний.',
  tickerTitle: (symbol) => `Назву $${symbol} мають багато токенів`,
  title: 'Лінза',
  tokenOf: (index, count) => `Токен ${index} з ${count}`,
  tryAgain: 'Спробувати ще',
}

export const LENS_COPY: Record<SourceLanguage, LensCopy> = { en: EN, uk: UK }
