import type { FeatureKey, ModeName, StartTab } from '@/features/my-lunko/util/features'
import type { SourceLanguage } from '@/i18n/language'
import type { BaseChoice, ThemeName } from '@/ui/look'

// The words of the Me tab. Terms follow the product glossary (Me, My LUNKO, the three modes,
// Start tab, Swap & stocks, Theme); the money line follows P-14 (3) and the approved claim
// "keys stay in your wallet".

export interface SettingsCopy {
  title: string
  tabs: { chats: string; money: string; lunko: string; menu: string }
  myLunko: string
  myLunkoInfo: string
  modes: Record<ModeName, { title: string; hint: string }>
  features: Record<FeatureKey, { title: string; hint: string }>
  /** The sheet that changes the name friends see (T-216): the Menu card opens it. */
  friendsName: { edit: string; info: string; ours: string; save: string; title: string }
  needsMoney: string
  startTab: string
  startTabs: Record<StartTab, string>
  moneyOffTitle: string
  moneyOffBody: string
  moneyOffKeep: string
  moneyOffConfirm: string
  look: string
  base: Record<BaseChoice, string>
  theme: string
  themes: Record<ThemeName, string>
  /** Menu's row and screen for the language the person reads and the app speaks (G-12). */
  language: string
  /** Menu's row and screen for the currency of every «≈» (G-12, C-139). */
  currency: string
  about: string
  aboutHint: string
  terms: string
  privacyPolicy: string
  privacy: string
  privacyHint: string
}

const EN: SettingsCopy = {
  about: 'About LUNKO',
  aboutHint: 'Translation, market data and the demo bot',
  base: { daylight: 'Daylight', system: 'Auto', twilight: 'Twilight' },
  features: {
    helper: { hint: 'Lunko’s hints and moods', title: 'Lunko the helper' },
    lens: { hint: 'Lens, Market and Living Cards', title: 'Lens & analytics' },
    money: { hint: 'Balance, transfers and top-ups', title: 'Money' },
    swap: { hint: 'Swap, buy and sell', title: 'Swap & stocks' },
    translate: { hint: 'Incoming messages, on this phone', title: 'Translation' },
  },
  friendsName: {
    edit: 'Change your name for friends',
    info: 'Only friends see the name, in chats. It travels encrypted: the LUNKO server can’t see it.',
    ours: 'This name belongs to LUNKO. Choose another.',
    save: 'Save',
    title: 'Name for friends',
  },
  language: 'Language',
  currency: 'Currency',
  look: 'Look',
  modes: {
    friends: { hint: 'Chats, transfers, translation', title: 'Friends & trips' },
    market: { hint: 'Everything on, Market first', title: 'Market & analytics' },
    messenger: { hint: 'Only chats and calls', title: 'Messenger only' },
    wallet: { hint: 'Money and Market first, Chats in Menu', title: 'Wallet only' },
  },
  moneyOffBody:
    'Your funds stay on the Solana network and your keys stay in your wallet. Switch Money back on and everything returns as it was.',
  moneyOffConfirm: 'Switch off Money',
  moneyOffKeep: 'Keep Money on',
  moneyOffTitle: 'Switch off Money?',
  myLunko: 'My LUNKO',
  myLunkoInfo:
    'Switch off what you do not need: it disappears from the tabs, chats and notifications. Chats, calls and security always stay. Your choice stays on this phone.',
  needsMoney: 'Needs Money',
  privacy: 'Privacy',
  privacyHint: 'No phone number, under a pseudonym',
  privacyPolicy: 'Privacy Policy',
  startTab: 'Start tab',
  startTabs: { chats: 'Chats', lunko: 'Lunko', money: 'Money' },
  tabs: { chats: 'Chats', lunko: 'Lunko', menu: 'Menu', money: 'Money' },
  terms: 'Terms of Use',
  theme: 'Theme',
  themes: {
    blue: 'Blue',
    green: 'Green',
    mint: 'Mint',
    orange: 'Orange',
    pink: 'Pink',
    sky: 'Sky',
    violet: 'Violet',
    yellow: 'Yellow',
  },
  title: 'Menu',
}

const UK: SettingsCopy = {
  about: 'Про LUNKO',
  aboutHint: 'Переклад, дані ринку й демо-бот',
  base: { daylight: 'Світла', system: 'Авто', twilight: 'Темна' },
  features: {
    helper: { hint: 'Підказки й настрій Lunko', title: 'Помічник Lunko' },
    lens: { hint: 'Лінза, Ринок і Живі картки', title: 'Лінза й аналітика' },
    money: { hint: 'Баланс, перекази й поповнення', title: 'Гроші' },
    swap: { hint: 'Обмін, купівля й продаж', title: 'Обмін і акції' },
    translate: { hint: 'Вхідні повідомлення, на цьому телефоні', title: 'Переклад' },
  },
  friendsName: {
    edit: 'Змінити ім’я для друзів',
    info: 'Ім’я бачать лише друзі в чатах. Воно йде зашифрованим: сервер LUNKO його не бачить.',
    ours: 'Це ім’я належить LUNKO. Обери інше.',
    save: 'Зберегти',
    title: 'Ім’я для друзів',
  },
  language: 'Мова',
  currency: 'Валюта',
  look: 'Вигляд',
  modes: {
    friends: { hint: 'Чати, перекази, переклад', title: 'Друзі й поїздки' },
    market: { hint: 'Усе ввімкнено, Ринок першим', title: 'Ринок і аналітика' },
    messenger: { hint: 'Лише чати й дзвінки', title: 'Тільки месенджер' },
    wallet: { hint: 'Гроші й Ринок першими, Чати в Меню', title: 'Тільки гаманець' },
  },
  moneyOffBody:
    'Кошти лишаються в мережі Solana, ключі — у твоєму гаманці. Увімкнеш Гроші знову — усе повернеться, як було.',
  moneyOffConfirm: 'Вимкнути Гроші',
  moneyOffKeep: 'Лишити ввімкненими',
  moneyOffTitle: 'Вимкнути Гроші?',
  myLunko: 'Мій LUNKO',
  myLunkoInfo:
    'Вимкни те, що не потрібно: воно зникне з вкладок, чатів і сповіщень. Чати, дзвінки й безпека лишаються завжди. Вибір зберігається лише на цьому телефоні.',
  needsMoney: 'Потрібні Гроші',
  privacy: 'Приватність',
  privacyHint: 'Без номера телефону, під псевдонімом',
  privacyPolicy: 'Політика приватності',
  startTab: 'Стартова вкладка',
  startTabs: { chats: 'Чати', lunko: 'Lunko', money: 'Гроші' },
  tabs: { chats: 'Чати', lunko: 'Lunko', menu: 'Меню', money: 'Гроші' },
  terms: 'Умови користування',
  theme: 'Тема',
  themes: {
    blue: 'Синя',
    green: 'Зелена',
    mint: 'М’ятна',
    orange: 'Помаранчева',
    pink: 'Рожева',
    sky: 'Блакитна',
    violet: 'Фіолетова',
    yellow: 'Жовта',
  },
  title: 'Меню',
}

export const SETTINGS_COPY: Record<SourceLanguage, SettingsCopy> = { en: EN, uk: UK }
