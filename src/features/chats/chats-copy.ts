import type { UiLanguage } from '@/i18n/language'

// The words of Chats. The bot lines are required on every bot chat, word for word (H-03, CLAIMS):
// "Demo bot" and "This is a conversation with the LUNKO server".

export interface ChatsCopy {
  title: string
  back: string
  botLabel: string
  botServerLine: string
  miaHint: string
  sayHi: string
  opening: string
  notOpened: string
  checkConnection: string
  tryAgain: string
  notSent: string
  message: string
  send: string
  clear: string
  clearTitle: string
  clearBody: string
  cancel: string
  unavailableTitle: string
  unavailableBody: string
  translating: (language: string) => string
  translated: string
  /** The short toggle on the bubble; the longer label is for screen readers. */
  showOriginal: string
  showOriginalLabel: string
  hideOriginal: string
  hideOriginalLabel: string
  translationInfoTitle: string
  translationInfo: string
  downloading: string
  translationUnavailable: string
  turnOn: (feature: string) => string
  features: { money: string; lens: string; translate: string }
  enable: string
}

const EN: ChatsCopy = {
  back: 'Back',
  botLabel: 'Demo bot',
  botServerLine: 'This is a conversation with the LUNKO server',
  cancel: 'Cancel',
  checkConnection: 'Check your internet connection and try again.',
  clear: 'Clear chat on this phone',
  clearBody: 'The messages disappear from this phone only.',
  clearTitle: 'Clear chat on this phone?',
  downloading: 'Downloading…',
  enable: 'Switch on',
  features: { lens: 'Lens & analytics', money: 'Money', translate: 'Translation' },
  hideOriginal: 'Hide',
  hideOriginalLabel: 'Hide original',
  message: 'Message',
  miaHint: 'Mia writes in her own language. Your phone translates her messages for you.',
  notOpened: 'The chat did not open',
  notSent: 'Not sent',
  opening: 'Opening the chat…',
  sayHi: 'Say hi 👋',
  send: 'Send',
  showOriginal: 'Original',
  showOriginalLabel: 'Show original',
  title: 'Chats',
  translated: 'Translated on this phone',
  translating: (language) => `Translating on this phone into ${language}…`,
  translationInfo:
    'Each language downloads once, up to about 60 MB. After that, translation happens on this phone, offline: the message never leaves it.',
  translationInfoTitle: 'Translation on this phone',
  translationUnavailable: 'Translation is not available on this device',
  tryAgain: 'Try again',
  turnOn: (feature) => `Switch on ${feature} to see this`,
  unavailableBody: 'Please try again later.',
  unavailableTitle: 'Mia is not available',
}

const UK: ChatsCopy = {
  back: 'Назад',
  botLabel: 'Демо-бот',
  botServerLine: 'Це розмова з сервером LUNKO',
  cancel: 'Скасувати',
  checkConnection: 'Перевір інтернет і спробуй ще раз.',
  clear: 'Очистити чат на цьому телефоні',
  clearBody: 'Повідомлення зникнуть лише з цього телефона.',
  clearTitle: 'Очистити чат на цьому телефоні?',
  downloading: 'Завантаження…',
  enable: 'Увімкнути',
  features: { lens: 'Лінзу й аналітику', money: 'Гроші', translate: 'Переклад' },
  hideOriginal: 'Сховати',
  hideOriginalLabel: 'Сховати оригінал',
  message: 'Повідомлення',
  miaHint: 'Mia пише своєю мовою. Телефон перекладає її повідомлення для тебе.',
  notOpened: 'Чат не відкрився',
  notSent: 'Не надіслано',
  opening: 'Відкриваю чат…',
  sayHi: 'Привітатися 👋',
  send: 'Надіслати',
  showOriginal: 'Оригінал',
  showOriginalLabel: 'Показати оригінал',
  title: 'Чати',
  translated: 'Перекладено на телефоні',
  translating: (language) => `Перекладаю на телефоні: ${language}…`,
  translationInfo:
    'Кожна мова завантажується один раз, до 60 МБ. Далі переклад відбувається на цьому телефоні без інтернету: повідомлення його не залишає.',
  translationInfoTitle: 'Переклад на телефоні',
  translationUnavailable: 'Переклад недоступний на цьому пристрої',
  tryAgain: 'Спробувати ще',
  turnOn: (feature) => `Увімкни ${feature}, щоб побачити`,
  unavailableBody: 'Спробуй трохи пізніше.',
  unavailableTitle: 'Mia зараз недоступна',
}

export const CHATS_COPY: Record<UiLanguage, ChatsCopy> = { en: EN, uk: UK }

const LANGUAGE_NAMES_UK: Record<string, string> = {
  ar: 'арабська',
  cs: 'чеська',
  de: 'німецька',
  en: 'англійська',
  es: 'іспанська',
  fr: 'французька',
  hi: 'гінді',
  id: 'індонезійська',
  it: 'італійська',
  ja: 'японська',
  ko: 'корейська',
  nl: 'нідерландська',
  pl: 'польська',
  pt: 'португальська',
  ro: 'румунська',
  sv: 'шведська',
  th: 'тайська',
  tr: 'турецька',
  uk: 'українська',
  vi: "в'єтнамська",
  zh: 'китайська',
}

/** A language's name in the app's language; English names come from the reader-language list. */
export function languageNameIn(lang: UiLanguage, code: string, english: (code: string) => string): string {
  return lang === 'uk' ? (LANGUAGE_NAMES_UK[code] ?? code.toUpperCase()) : english(code)
}
