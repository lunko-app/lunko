import type { SourceLanguage } from '@/i18n/languages'

// The words of a chat by exact @name: Menu's «Findable by handle» switch and the «New chat» screen. The
// lines about who can find whom and what LUNKO keeps (`menuInfo`, `fieldInfo`, `foundNote`) are the accepted
// public lines, word for word. One «not found» for every reason, and the two limits each in their own words:
// a network's limit never tells a person that they searched too much.

export interface FindCopy {
  /** Menu's row with the switch. */
  menuRow: string
  /** Under the (i) beside the row. */
  menuInfo: string
  /** The switch went back: the change did not reach the server. */
  switchFailed: string
  /** The screen's title, and the chats list's button. */
  newChat: string
  field: string
  find: string
  /** Under the (i) beside the field. */
  fieldInfo: string
  write: string
  foundNote: string
  notFound: (handle: string) => string
  limited: string
  networkLimited: string
  offline: string
  failed: string
  self: string
  needName: string
}

const EN: FindCopy = {
  failed: "Couldn't search right now. Try again.",
  field: '@handle',
  fieldInfo:
    "LUNKO has no directory of people: you can only find someone by their exact handle. Searches per day are limited, and LUNKO doesn't record who you looked for.",
  find: 'Find',
  foundNote: "They'll decide whether to reply.",
  limited: 'Too many searches today. Try tomorrow or ask for their link or QR.',
  menuInfo:
    "People can find you by handle only if you turn this on. Anyone who knows your exact handle can then write to you. A first message from someone new lands in Requests, and you won't see messages from people you blocked.",
  menuRow: 'Findable by handle',
  needName: 'Claim your own handle first to find people.',
  networkLimited: "Search isn't available from this network right now. Try later or ask for their link or QR.",
  newChat: 'New chat',
  notFound: (handle) =>
    `Couldn't find @${handle}. They may not have turned on Findable by handle. Ask for their link or QR.`,
  offline: 'You need a connection to find someone.',
  self: "That's your handle.",
  switchFailed: "Couldn't change this. Check your connection and try again.",
  write: 'Write',
}

const UK: FindCopy = {
  failed: 'Не вдалося знайти. Спробуй ще раз.',
  field: "@ім'я",
  fieldInfo:
    'Каталогу людей у LUNKO немає: знайти можна лише за точним @іменем. Кількість пошуків на добу обмежена, і LUNKO не записує, кого ти шукав.',
  find: 'Знайти',
  foundNote: 'Людина сама вирішить, чи відповідати.',
  limited: 'Забагато пошуків за сьогодні. Спробуй завтра або попроси посилання чи QR.',
  menuInfo:
    "Знайти тебе за @іменем можна, лише якщо ти це ввімкнеш. Хто знає твоє точне @ім'я, зможе написати тобі. Перше повідомлення від нової людини прийде в «Запити», а повідомлень від заблокованих ти не побачиш.",
  menuRow: 'Можна знайти за @іменем',
  needName: "Щоб шукати людей, спершу візьми своє @ім'я.",
  networkLimited: 'Пошук зараз недоступний із цієї мережі. Спробуй пізніше або попроси посилання чи QR.',
  newChat: 'Новий чат',
  notFound: (handle) => `Не знайшли @${handle}. Можливо, людина не вмикала пошук за @іменем. Попроси посилання або QR.`,
  offline: 'Потрібен інтернет, щоб знайти людину.',
  self: "Це твоє @ім'я.",
  switchFailed: 'Не вдалося змінити. Перевір інтернет і спробуй ще раз.',
  write: 'Написати',
}

export const FIND_COPY: Record<SourceLanguage, FindCopy> = { en: EN, uk: UK }
