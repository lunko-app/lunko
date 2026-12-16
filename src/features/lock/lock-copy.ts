import type { SourceLanguage } from '@/i18n/languages'

// The words of the app lock: Menu's «App lock» screen, choosing a PIN, the lock layer on entry, in Money, before
// signing and before the recovery key, and «Forgot your PIN?». The lines about data and safety (`info`,
// `forgotWipe`) are the accepted public lines, word for word. No technical text: no key, store or system names.

export interface LockCopy {
  /** Menu's row and the screen's title. */
  menuRow: string
  stateOff: string
  stateBio: string
  statePin: string
  /** The one-time offer on the first visit to Money. */
  offerTitle: string
  offerLead: string
  turnOn: string
  notNow: string
  /** Choosing a PIN. */
  createTitle: string
  createLead: string
  repeatTitle: string
  mismatch: string
  tooSimple: string
  bioOfferTitle: string
  bioOfferLead: string
  useBio: string
  pinOnly: string
  /** The lock layer. */
  unlockTitle: string
  unlockMoney: string
  unlockSign: string
  unlockKey: string
  /** The system fingerprint window's title, by purpose. */
  bioPrompt: string
  bioPromptMoney: string
  bioPromptSign: string
  bioPromptKey: string
  usePin: string
  wrongPin: (triesLeft: number) => string
  paused: (wait: string) => string
  /** A wait as the pause line says it: "30 s", "1 min", "1 h". */
  waitSeconds: (n: number) => string
  waitMinutes: (n: number) => string
  waitHours: (n: number) => string
  bioChanged: string
  bioUnavailable: string
  checkFailed: string
  /** The PIN pad, for a screen reader. */
  eraseDigit: string
  entered: (n: number, of: number) => string
  cancel: string
  /** Menu › App lock. */
  autoLockTitle: string
  autoLockNow: string
  autoLock1: string
  autoLock15: string
  fingerprint: string
  changePin: string
  pinChangedDuressOff: string
  turnOff: string
  turnOffLead: string
  /** Under (i): the accepted line. */
  info: string
  forgotPin: string
  /** Under «Forgot your PIN?», after `info`: the accepted line. */
  forgotWipe: string
  wipeRestart: string
  wipeHold: string
  saveFailed: string
  done: string
}

const EN: LockCopy = {
  autoLock1: 'After 1 min',
  autoLock15: 'After 15 min',
  autoLockNow: 'Immediately',
  autoLockTitle: 'Lock after leaving',
  bioChanged: 'Fingerprints on this phone changed. Enter your PIN to use your fingerprint again.',
  bioOfferLead: 'Your PIN stays as the backup.',
  bioOfferTitle: 'Unlock with your fingerprint?',
  bioPrompt: 'Unlock LUNKO',
  bioPromptKey: 'Show recovery key',
  bioPromptMoney: 'Open Money',
  bioPromptSign: 'Confirm signing',
  bioUnavailable: "Fingerprint isn't available right now. Enter your PIN.",
  cancel: 'Cancel',
  changePin: 'Change PIN',
  checkFailed: "Couldn't check your PIN. Try again.",
  createLead: "Don't reuse your phone's PIN.",
  createTitle: 'Choose a 6-digit PIN',
  done: 'Done',
  entered: (n, of) => `${n} of ${of} digits entered`,
  eraseDigit: 'Delete digit',
  fingerprint: 'Fingerprint',
  forgotPin: 'Forgot your PIN?',
  forgotWipe:
    "You can wipe LUNKO's data on this phone: your recovery key brings your handle back. Earlier messages won't come back.",
  info: "Only this phone knows your PIN: LUNKO can't remind you of it.",
  menuRow: 'App lock',
  mismatch: "The PINs didn't match. Choose one again.",
  notNow: 'Not now',
  offerLead: "We'll ask for your PIN or fingerprint when you open LUNKO, open Money and before you pay outside Money.",
  offerTitle: 'Lock LUNKO with a PIN?',
  paused: (wait) => `Too many tries. Try again in ${wait}`,
  pinChangedDuressOff: 'Your new PIN turned off the duress PIN. Set it again if you need it.',
  pinOnly: 'PIN only',
  repeatTitle: 'Repeat your PIN',
  saveFailed: "Couldn't save your PIN. Try again.",
  stateBio: 'PIN and fingerprint',
  stateOff: 'Off',
  statePin: 'PIN only',
  tooSimple: 'That PIN is easy to guess. Pick less obvious digits.',
  turnOff: 'Turn off app lock',
  turnOffLead: 'LUNKO will open without a PIN. The duress PIN turns off too.',
  turnOn: 'Turn on',
  unlockKey: 'Enter your PIN to show your recovery key',
  unlockMoney: 'Enter your PIN to open Money',
  unlockSign: 'Enter your PIN to sign',
  unlockTitle: 'Enter your PIN',
  useBio: 'Use fingerprint',
  usePin: 'Use PIN',
  waitHours: (n) => `${n} h`,
  waitMinutes: (n) => `${n} min`,
  waitSeconds: (n) => `${n} s`,
  wipeHold: 'Hold to wipe',
  wipeRestart: 'Wipe and start over',
  wrongPin: (triesLeft) => `Wrong PIN. Tries left: ${triesLeft}`,
}

const UK: LockCopy = {
  autoLock1: 'Через 1 хв',
  autoLock15: 'Через 15 хв',
  autoLockNow: 'Одразу',
  autoLockTitle: 'Закривати після виходу',
  bioChanged: 'Відбитки в телефоні змінилися. Введи PIN, щоб знову відкривати відбитком.',
  bioOfferLead: 'PIN лишається запасним шляхом.',
  bioOfferTitle: 'Відкривати відбитком?',
  bioPrompt: 'Відкрити LUNKO',
  bioPromptKey: 'Показати ключ відновлення',
  bioPromptMoney: 'Відкрити «Гроші»',
  bioPromptSign: 'Підтвердити підпис',
  bioUnavailable: 'Відбиток зараз недоступний. Введи PIN.',
  cancel: 'Скасувати',
  changePin: 'Змінити PIN',
  checkFailed: 'Не вдалося перевірити PIN. Спробуй ще раз.',
  createLead: 'Не бери PIN телефону.',
  createTitle: 'Придумай PIN із 6 цифр',
  done: 'Готово',
  entered: (n, of) => `Введено цифр: ${n} з ${of}`,
  eraseDigit: 'Стерти цифру',
  fingerprint: 'Відбиток',
  forgotPin: 'Забув PIN?',
  forgotWipe:
    "Можна стерти дані LUNKO на цьому телефоні: @ім'я повертає ключ відновлення. Старі повідомлення не повернуться.",
  info: 'PIN знає лише цей телефон: LUNKO не зможе його нагадати.',
  menuRow: 'Замок',
  mismatch: 'PIN не збігся. Придумай ще раз.',
  notNow: 'Не зараз',
  offerLead: 'PIN або відбиток питатимемо на вході в LUNKO, у «Гроші» і перед оплатою поза ними.',
  offerTitle: 'Закрити LUNKO PIN-кодом?',
  paused: (wait) => `Забагато спроб. Спробуй знову через ${wait}`,
  pinChangedDuressOff: 'Новий PIN вимкнув тривожний PIN. Задай його знову, якщо він потрібен.',
  pinOnly: 'Лише PIN',
  repeatTitle: 'Повтори PIN',
  saveFailed: 'Не вдалося зберегти PIN. Спробуй ще раз.',
  stateBio: 'PIN і відбиток',
  stateOff: 'Вимкнено',
  statePin: 'Лише PIN',
  tooSimple: 'Такий PIN легко вгадати. Візьми менш очевидні цифри.',
  turnOff: 'Вимкнути замок',
  turnOffLead: 'LUNKO відкриватиметься без PIN. Тривожний PIN теж вимкнеться.',
  turnOn: 'Увімкнути',
  unlockKey: 'PIN, щоб показати ключ відновлення',
  unlockMoney: 'PIN, щоб відкрити «Гроші»',
  unlockSign: 'PIN, щоб підписати',
  unlockTitle: 'Введи PIN',
  useBio: 'Так, відбитком',
  usePin: 'Ввести PIN',
  waitHours: (n) => `${n} год`,
  waitMinutes: (n) => `${n} хв`,
  waitSeconds: (n) => `${n} с`,
  wipeHold: 'Утримуй, щоб стерти',
  wipeRestart: 'Стерти й почати знову',
  wrongPin: (triesLeft) => `Неправильний PIN. Залишилось спроб: ${triesLeft}`,
}

export const LOCK_COPY: Record<SourceLanguage, LockCopy> = { en: EN, uk: UK }
