import type { SourceLanguage } from '@/i18n/languages'

// The recovery key's words: the step after sign-up, Menu's row and screen, and «I already have an
// account». The key is a code, never called a password or a secret phrase; the line under (i) of the
// restore screen says what comes back and what does not.

export interface RecoveryCopy {
  /** Menu's row, the key's own screen and the key field. */
  title: string
  menuHint: string
  /** The step right after the @name is claimed. */
  keyTitle: string
  keyLead: (handle: string) => string
  /** Under (i): where to keep the key and why. */
  info: string
  inMenu: string
  /** The confirmation that opens «Continue». */
  saved: string
  continue: string
  /** Menu's screen keeps the key covered until a tap. */
  show: string
  hide: string
  readFailed: string
  /** The quiet second action of sign-in. */
  haveAccount: string
  restoreTitle: string
  restoreLead: string
  /** Under (i) of the restore screen: the @name comes back, earlier chats do not. */
  restoreInfo: string
  keyHint: string
  restore: string
  restoring: string
  badCode: string
  noAccount: (handle: string) => string
  wrongKey: (handle: string) => string
  phoneHasName: (handle: string) => string
  offline: string
  later: string
  failed: string
}

const EN: RecoveryCopy = {
  badCode: 'The key has a typo. Check each group and try again.',
  continue: 'Continue',
  failed: 'Something went wrong. Try again.',
  haveAccount: 'I already have an account',
  hide: 'Hide key',
  info: 'Keep the key where only you can see it: in a password manager or on paper. Anyone who has it can sign in as you. LUNKO can’t restore it for you.',
  inMenu: 'You’ll also find it in Menu → Recovery key.',
  keyHint: '56 characters; spaces and case don’t matter',
  keyLead: (handle) => `Save it: it brings @${handle} back after a reinstall or on a new phone.`,
  keyTitle: 'Your recovery key',
  later: 'Can’t check right now. Try again in a minute.',
  menuHint: 'Brings your @name back on a new phone',
  noAccount: (handle) => `There’s no account @${handle}. Check the @name.`,
  offline: 'You need the internet to restore an account.',
  phoneHasName: (handle) => `This phone already has @${handle}. Go back and continue as @${handle}.`,
  readFailed: 'Couldn’t show the key. Try again.',
  restore: 'Restore',
  restoreInfo: 'The key brings back your @name. Earlier chats stay only on the old phone.',
  restoreLead: 'Enter your @name and recovery key.',
  restoreTitle: 'Restore your account',
  restoring: 'Checking the key…',
  saved: 'I’ve saved the key',
  show: 'Show key',
  title: 'Recovery key',
  wrongKey: (handle) => `This key isn’t for @${handle}. Check the @name and the key.`,
}

const UK: RecoveryCopy = {
  badCode: 'У ключі помилка. Звір кожну групу й спробуй ще раз.',
  continue: 'Продовжити',
  failed: 'Щось пішло не так. Спробуй ще раз.',
  haveAccount: 'У мене вже є обліковий запис',
  hide: 'Сховати ключ',
  info: 'Тримай ключ там, де його бачиш лише ти: у менеджері паролів чи на папері. Хто має ключ, може увійти як ти. LUNKO не відновить його за тебе.',
  inMenu: 'Він також є в Меню → Ключ відновлення.',
  keyHint: '56 знаків; пробіли й регістр не важливі',
  keyLead: (handle) => `Збережи його: він поверне @${handle} після перевстановлення чи на новому телефоні.`,
  keyTitle: 'Твій ключ відновлення',
  later: 'Зараз не можу перевірити. Спробуй за хвилину.',
  menuHint: 'Повертає @ім’я на новому телефоні',
  noAccount: (handle) => `Облікового запису @${handle} немає. Перевір @ім’я.`,
  offline: 'Потрібен інтернет, щоб повернути обліковий запис.',
  phoneHasName: (handle) => `На цьому телефоні вже є @${handle}. Повернися назад і продовж як @${handle}.`,
  readFailed: 'Не вдалося показати ключ. Спробуй ще раз.',
  restore: 'Повернути',
  restoreInfo: 'Ключ повертає твоє @ім’я. Попередні чати лишаються лише на старому телефоні.',
  restoreLead: 'Введи своє @ім’я і ключ відновлення.',
  restoreTitle: 'Повернути обліковий запис',
  restoring: 'Перевіряю ключ…',
  saved: 'Ключ збережено',
  show: 'Показати ключ',
  title: 'Ключ відновлення',
  wrongKey: (handle) => `Цей ключ не від @${handle}. Перевір @ім’я і ключ.`,
}

export const RECOVERY_COPY: Record<SourceLanguage, RecoveryCopy> = { en: EN, uk: UK }
