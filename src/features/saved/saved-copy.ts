import type { SourceLanguage } from '@/i18n/language'
import { plural } from '@/i18n/plural'

// Words for «Збережене» / "Saved"
// and «Акція як гроші» / "Stock as money".
// Zero forbidden words (no "dividends", "own shares", "yield", "interest", etc.).

export interface SavedCopy {
  title: string
  pinnedSubtitle: string
  pinnedCount: (count: number) => string
  encryptedBadge: string
  encryptedInfoTitle: string
  encryptedInfoBody: string
  /** Saved cannot open because the phone's key store did not answer: nothing is shown or written. */
  failed: string
  /** Opens Saved again after it did not open. */
  tryAgain: string
  /** A photo whose details could not be removed, or that could not be resized, is not kept at all. */
  photoNotSaved: string
  searchPlaceholder: string
  clearSearch: string
  filters: {
    all: string
    inbox: string
    notes: string
    assets: string
  }
  actions: {
    newNote: string
    addPhoto: string
    newFolder: string
    exportMd: string
    save: string
    saved: string
    saveCard: string
    edit: string
    delete: string
    cancel: string
  }
  editor: {
    newTitle: string
    editTitle: string
    titlePlaceholder: string
    bodyPlaceholder: string
    folderLabel: string
    privateNoteLabel: string
    privateNotePlaceholder: string
  }
  folderSheet: {
    title: string
    placeholder: string
    create: string
  }
  /** Asked before an entry is deleted: it cannot be brought back. */
  deleteSheet: {
    title: string
    body: string
  }
  exportSheet: {
    title: string
    disclosure: string
    confirm: string
  }
  card: {
    sinceSaved: (change: string) => string
    savedPrice: (price: string) => string
    noSavedPrice: string
    openAsset: string
    openLink: string
    /** A saved link that did not open: what happened, in plain words. */
    linkNotOpened: string
    photoLabel: string
  }
  empty: {
    title: string
    body: string
    noMatches: string
  }
  stockMoney: {
    sectionTitle: string
    toSavings: string
    inSavings: string
    sendInChat: string
    setAsPrice: string
    multiplierLabel: string
    multiplierValue: (mult: string) => string
    balanceChangeLabel: string
    balanceChangeSince: (change: string) => string
    recordBaseline: string
    baselineRecorded: string
    multiplierInfoTitle: string
    multiplierInfoBody: string
    savingsSheetTitle: (symbol: string) => string
    savingsSheetBody: string
    savingsNonCustodial: string
    savingsSaveAction: string
    sendSheetTitle: (symbol: string) => string
    sendRuleReady: string
    sendRulePaused: string
    sendRuleRestricted: string
    sendRecipientRule: string
    sendPickChat: string
    sendNoChats: string
    sendOpenChat: (name: string) => string
  }
}

const EN: SavedCopy = {
  actions: {
    addPhoto: 'Photo',
    cancel: 'Cancel',
    delete: 'Delete',
    edit: 'Edit',
    exportMd: 'Export .md',
    newFolder: 'Folder',
    newNote: 'New note',
    save: 'Save',
    saveCard: 'Save card',
    saved: 'Saved',
  },
  card: {
    linkNotOpened: 'Couldn’t open this link. LUNKO opens only pages with a secure connection.',
    noSavedPrice: 'Saved offline',
    openAsset: 'Open card',
    openLink: 'Open link',
    photoLabel: 'Photo',
    savedPrice: (price) => `At save: ${price}`,
    sinceSaved: (change) => `${change} since saved`,
  },
  clearSearch: 'Clear search',
  deleteSheet: { body: 'It leaves Saved on this phone, and it can’t be brought back.', title: 'Delete this entry?' },
  editor: {
    bodyPlaceholder: 'Write a note, checklist, or paste a link…',
    editTitle: 'Edit note',
    folderLabel: 'Folder',
    newTitle: 'New note',
    privateNoteLabel: 'Private note',
    privateNotePlaceholder: 'Why you saved this asset (kept on this phone)…',
    titlePlaceholder: 'Title (optional)',
  },
  empty: {
    body: 'Keep notes, links, photos, and asset cards on this phone — even offline.',
    noMatches: 'Nothing in Saved matches your search.',
    title: 'Your private notebook',
  },
  encryptedBadge: 'On this phone',
  encryptedInfoBody:
    'Notes, folders, and private remarks on asset cards are encrypted on this phone; photos stay on this phone. None of it is uploaded to our servers. Clearing the cache leaves them intact; deleting your account wipes them.',
  encryptedInfoTitle: 'Encrypted on this phone',
  exportSheet: {
    confirm: 'Export Markdown',
    disclosure:
      'In the exported .md file, your notes and folders are plain text without encryption so Obsidian or another editor can open them. Keys and service tokens are never included.',
    title: 'Export for Obsidian',
  },
  failed: 'Saved did not open on this phone. Try again.',
  filters: {
    all: 'All',
    assets: 'Assets',
    inbox: 'Inbox',
    notes: 'Notes',
  },
  folderSheet: {
    create: 'Create folder',
    placeholder: 'Folder name',
    title: 'New folder',
  },
  photoNotSaved: 'This photo was not saved. Try another one.',
  pinnedCount: (count) => `${count} ${plural('en', count, { one: 'item', other: 'items' })} on this phone`,
  pinnedSubtitle: 'A chat with yourself for notes, photos and cards',
  searchPlaceholder: 'Search Saved',
  stockMoney: {
    balanceChangeLabel: 'Token amount change',
    balanceChangeSince: (change) => `${change} from multiplier`,
    baselineRecorded: 'Recorded on this phone',
    inSavings: 'In Savings',
    multiplierInfoBody:
      'Your phone compares this tokenized stock’s current multiplier on the Solana network with the multiplier recorded on your phone. A reason for a change is shown only when provided by the issuer.',
    multiplierInfoTitle: 'How token balance changes work',
    multiplierLabel: 'Token multiplier',
    multiplierValue: (mult) => `×${mult}`,
    recordBaseline: 'Track from today',
    savingsNonCustodial: 'LUNKO never holds the money in your savings goals and never signs for you.',
    savingsSaveAction: 'Save to Savings & Saved',
    savingsSheetBody:
      'Keep this tokenized stock in your goals with a private note. Your phone records today’s price and token multiplier on Solana so you can see how both change over time.',
    savingsSheetTitle: (symbol) => `${symbol} in Savings`,
    sectionTitle: 'Use like money',
    sendInChat: 'Send',
    sendNoChats: 'No personal chats yet. Invite a friend to send tokenized stocks in chat.',
    sendOpenChat: (name) => `Open chat with ${name}`,
    sendPickChat: 'Choose a chat to verify recipient address and send:',
    sendRecipientRule:
      'LUNKO checks the recipient’s wallet address in your encrypted chat before opening your wallet to sign.',
    sendRulePaused: 'Transfers of this token are currently paused by the issuer.',
    sendRuleReady: 'Direct transfer on Solana is available.',
    sendRuleRestricted: 'This token requires issuer authorization before transfer.',
    sendSheetTitle: (symbol) => `Send ${symbol} in chat`,
    setAsPrice: 'Set as price',
    toSavings: 'To Savings',
  },
  title: 'Saved',
  tryAgain: 'Try again',
}

const UK: SavedCopy = {
  actions: {
    addPhoto: 'Фото',
    cancel: 'Скасувати',
    delete: 'Видалити',
    edit: 'Змінити',
    exportMd: 'Експорт .md',
    newFolder: 'Тека',
    newNote: 'Нотатка',
    save: 'Зберегти',
    saveCard: 'У Збережене',
    saved: 'Збережено',
  },
  card: {
    linkNotOpened: 'Не вдалося відкрити посилання. LUNKO відкриває лише сторінки із захищеним з’єднанням.',
    noSavedPrice: 'Збережено офлайн',
    openAsset: 'Відкрити картку',
    openLink: 'Відкрити посилання',
    photoLabel: 'Фото',
    savedPrice: (price) => `Під час збереження: ${price}`,
    sinceSaved: (change) => `${change} від збереження`,
  },
  clearSearch: 'Очистити пошук',
  deleteSheet: {
    body: 'Він зникне зі «Збереженого» на цьому телефоні, і повернути його не вийде.',
    title: 'Видалити запис?',
  },
  editor: {
    bodyPlaceholder: 'Напиши нотатку, список справ або встав посилання…',
    editTitle: 'Редагувати нотатку',
    folderLabel: 'Тека',
    newTitle: 'Нова нотатка',
    privateNoteLabel: 'Приватна нотатка',
    privateNotePlaceholder: 'Чому ти зберіг цей актив (лишається на телефоні)…',
    titlePlaceholder: 'Заголовок (необов’язково)',
  },
  empty: {
    body: 'Тримай нотатки, посилання, фото й картки активів на цьому телефоні — навіть без мережі.',
    noMatches: 'У «Збереженому» нічого не знайдено за цим запитом.',
    title: 'Твій особистий записник',
  },
  encryptedBadge: 'На телефоні',
  encryptedInfoBody:
    'Нотатки, теки й приватні помітки на картках активів зашифровані на цьому телефоні; фото лишаються на цьому телефоні. Ніщо з цього не вивантажується на наші сервери. Очищення кешу їх не чіпає; видалення облікового запису стирає їх.',
  encryptedInfoTitle: 'Зашифровано на цьому телефоні',
  exportSheet: {
    confirm: 'Експортувати Markdown',
    disclosure:
      'У файлі .md вибрані нотатки й теки зберігаються звичайним текстом без шифрування, щоб їх відкрив Obsidian або інший редактор. Ключі та службові токени в експорт ніколи не входять.',
    title: 'Експорт для Obsidian',
  },
  failed: 'Збережене не відкрилося на цьому телефоні. Спробуй ще раз.',
  filters: {
    all: 'Усе',
    assets: 'Активи',
    inbox: 'Вхідні',
    notes: 'Нотатки',
  },
  folderSheet: {
    create: 'Створити теку',
    placeholder: 'Назва теки',
    title: 'Нова тека',
  },
  photoNotSaved: 'Це фото не збережено. Спробуй інше.',
  pinnedCount: (count) =>
    `${count} ${plural('uk', count, { few: 'записи', many: 'записів', one: 'запис', other: 'запису' })} на цьому телефоні`,
  pinnedSubtitle: 'Чат із собою для нотаток, фото й карток',
  searchPlaceholder: 'Пошук у Збереженому',
  stockMoney: {
    balanceChangeLabel: 'Зміна кількості токенів',
    balanceChangeSince: (change) => `${change} за множником`,
    baselineRecorded: 'Записано на телефоні',
    inSavings: 'У Скарбничці',
    multiplierInfoBody:
      'Телефон порівнює поточний множник цієї токенізованої акції в мережі Solana з множником, записаним на твоєму телефоні. Причину зміни показуємо лише тоді, коли її надає емітент.',
    multiplierInfoTitle: 'Як змінюється кількість токенів',
    multiplierLabel: 'Множник токена',
    multiplierValue: (mult) => `×${mult}`,
    recordBaseline: 'Відстежувати від сьогодні',
    savingsNonCustodial: 'LUNKO не тримає коштів Скарбнички й нічого за тебе не підписує.',
    savingsSaveAction: 'Зберегти у Скарбничку й Збережене',
    savingsSheetBody:
      'Додай токенізовану акцію до своїх цілей із приватною нотаткою. Телефон запам’ятає сьогоднішню ціну й множник токена в Solana, щоб показувати, як обидва змінилися від цього дня.',
    savingsSheetTitle: (symbol) => `${symbol} у Скарбничці`,
    sectionTitle: 'Акція як гроші',
    sendInChat: 'Надіслати',
    sendNoChats: 'Особистих чатів ще немає. Запроси друга, щоб надіслати токенізовану акцію в чаті.',
    sendOpenChat: (name) => `Відкрити чат із ${name}`,
    sendPickChat: 'Обери чат для перевірки адреси одержувача й переказу:',
    sendRecipientRule:
      'LUNKO перевіряє адресу гаманця одержувача у зашифрованому чаті перед тим, як відкрити гаманець для підпису.',
    sendRulePaused: 'Перекази цього токена зараз призупинені емітентом.',
    sendRuleReady: 'Прямий переказ у мережі Solana доступний.',
    sendRuleRestricted: 'Цей токен потребує дозволу емітента перед переказом.',
    sendSheetTitle: (symbol) => `Надіслати ${symbol} у чаті`,
    setAsPrice: 'Призначити ціною',
    toSavings: 'У Скарбничку',
  },
  title: 'Збережене',
  tryAgain: 'Спробувати ще',
}

export const SAVED_COPY: Record<SourceLanguage, SavedCopy> = { en: EN, uk: UK }
