import { CATALOGS } from '@/i18n/catalogs'
import type { SourceLanguage, UiLanguage } from '@/i18n/language'

// The words of Chats. The bot lines are required on every bot chat, word for word:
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
  /** A message of mine on its way to the server (a clock beside its time, said by screen readers). */
  sending: string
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
  /** People: the list, a chat, an invite. */
  newContact: string
  nameNotChecked: string
  nameInfoTitle: string
  nameInfo: string
  peopleEmptyTitle: string
  myQr: string
  scanQr: string
  requests: string
  requestTitle: string
  requestBody: string
  accept: string
  delete: string
  /** Under the request buttons when accepting or deleting did not reach the server. */
  acceptFailed: string
  deleteFailed: string
  /** A message from another app of a kind LUNKO cannot show yet (a photo, a file, a payment action). */
  unsupportedMessage: string
  hiddenUntilAccepted: string
  viaInvite: string
  encrypted: string
  previewCard: string
  previewRequest: string
  previewReceipt: string
  previewWalletAsk: string
  previewWallet: string
  /** A wallet address shared in a chat so the other person can send money. */
  wallet: {
    sendMoney: string
    askedByMe: string
    askTitle: (name: string) => string
    askBody: (name: string) => string
    share: string
    shared: string
    needsLink: string
    openMoney: string
    sharedByMe: (name: string) => string
    sharedTitle: (name: string) => string
    address: string
  }
  listFailed: string
  /** My QR code. */
  shareLink: string
  shareText: (link: string) => string
  qrInfoTitle: string
  qrInfo: string
  qrLabel: (handle: string) => string
  /** The scanner. */
  scanHint: string
  closeCamera: string
  cameraNeeded: string
  allowCamera: string
  openSettings: string
  notInviteTitle: string
  notInviteBody: string
  scanAgain: string
  /** Opening an invite. */
  checkingInvite: string
  ownInviteTitle: string
  ownInviteBody: string
  inviteRefusedTitle: (handle: string) => string
  inviteRefusedBody: string
  /** An invite link from another app asks before it tells the inviter who opened it. */
  startChat: string
  close: string
  /** Local on-device "Lunko, check …" composer bar. */
  check: {
    title: string
    hint: string
    asText: string
    sendCard: string
    searching: string
    noMatch: string
    tokenizedStock: string
  }
  /** Local on-device money command chip above the chat composer. */
  moneyCommand: {
    title: string
    buyAction: (asset: string) => string
    sellAction: (asset: string) => string
    sendAction: (asset: string, recipient: string) => string
    sendHereAction: (asset: string) => string
    openCard: string
    turnOnSwap: string
    turnOnMoney: string
    addRecipient: string
    unknownRecipient: (handle: string) => string
    supportedSendAssets: (assets: string) => string
  }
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
  sending: 'Sending…',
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
  unsupportedMessage: 'LUNKO cannot show this kind of message yet',
  accept: 'Accept',
  acceptFailed: 'Could not accept. Check your internet connection and try again.',
  allowCamera: 'Allow camera',
  cameraNeeded: 'LUNKO needs the camera to read a QR code.',
  checkingInvite: 'Checking the invite…',
  close: 'Close',
  closeCamera: 'Close the camera',
  delete: 'Delete',
  deleteFailed: 'Could not delete. Check your internet connection and try again.',
  encrypted: 'Messages are encrypted on your device using the open MLS standard',
  hiddenUntilAccepted: 'Shown after you accept',
  inviteRefusedBody: 'The LUNKO server says this chat belongs to someone else. No chat was opened.',
  inviteRefusedTitle: (handle) => `This invite is not from @${handle}`,
  listFailed: 'Chats did not load',
  myQr: 'My QR code',
  nameInfo:
    'LUNKO shows a name only after the LUNKO server confirms that this chat belongs to it. A name in a QR code or a message is not enough.',
  nameInfoTitle: 'Why there is no name',
  nameNotChecked: 'Name not verified',
  newContact: 'New contact',
  notInviteBody: 'Ask your friend to open Menu, then My QR code.',
  notInviteTitle: 'This is not a LUNKO invite',
  openSettings: 'Open settings',
  ownInviteBody: 'Show it to a friend: their phone opens a chat with you.',
  ownInviteTitle: 'This is your own QR code',
  peopleEmptyTitle: 'Chat with a friend',
  previewCard: 'Living Card',
  previewReceipt: 'Receipt',
  previewWallet: 'Wallet address',
  previewWalletAsk: 'Asks for a wallet address',
  wallet: {
    address: 'Wallet address',
    askBody: (name) =>
      `Share your wallet address with ${name}. ${name} will see it, and with it this wallet's balance and transfers on the Solana network.`,
    askTitle: (name) => `${name} wants to send you money`,
    askedByMe: 'You asked for a wallet address to send money',
    needsLink: 'Link a wallet to your name in Money first.',
    openMoney: 'Open Money',
    sendMoney: 'Send money',
    share: 'Share the address',
    shared: 'Address shared',
    sharedByMe: (name) => `You shared your wallet address with ${name}`,
    sharedTitle: (name) => `Wallet address from ${name}`,
  },
  previewRequest: 'Payment request',
  qrInfo:
    'A friend scans it with LUNKO, and a chat with you opens at once. It works for a week and carries only your @name and the address of your chats. Your friend’s phone checks the name with the LUNKO server before it shows it.',
  qrInfoTitle: 'About this QR code',
  qrLabel: (handle) => `QR code of @${handle}`,
  requestBody: 'Accept to reply. Photos, cards and payment requests show after you accept.',
  requestTitle: 'You don’t know this person yet',
  requests: 'Requests',
  scanAgain: 'Scan again',
  scanHint: 'Point the camera at your friend’s QR code',
  scanQr: 'Scan a QR code',
  shareLink: 'Share link',
  shareText: (link) => `Write to me in LUNKO: ${link}`,
  startChat: 'Start chat',
  viaInvite: 'Chat with an invite',
  check: {
    asText: 'Send as text',
    hint: 'Try SKR, NVDAx, SOL or paste an address…',
    noMatch: 'No Solana token found',
    searching: 'Searching…',
    sendCard: 'Check',
    title: 'Check token in chat',
    tokenizedStock: 'Tokenized stock',
  },
  moneyCommand: {
    addRecipient: 'Add an accepted contact’s @name to send money',
    buyAction: (asset) => `Buy ${asset}`,
    openCard: 'Open card',
    sellAction: (asset) => `Sell ${asset}`,
    sendAction: (asset, recipient) => `Send ${asset} to ${recipient}`,
    sendHereAction: (asset) => `Send ${asset}`,
    supportedSendAssets: (assets) => `Chat transfers work with ${assets}`,
    title: 'Quick money card',
    turnOnMoney: 'Switch on Money to open the transfer card',
    turnOnSwap: 'Switch on Swap & stocks to open the card',
    unknownRecipient: (handle) => `Open an accepted chat with @${handle} first`,
  },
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
  sending: 'Надсилається…',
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
  turnOn: (feature) => `Увімкни ${feature}, щоб побачити це`,
  unavailableBody: 'Спробуй трохи пізніше.',
  unavailableTitle: 'Mia зараз недоступна',
  unsupportedMessage: 'LUNKO поки не показує такі повідомлення',
  accept: 'Прийняти',
  acceptFailed: 'Не вдалося прийняти. Перевір інтернет і спробуй ще раз.',
  allowCamera: 'Дозволити камеру',
  cameraNeeded: 'Щоб прочитати QR, LUNKO потрібна камера.',
  checkingInvite: 'Перевіряю запрошення…',
  close: 'Закрити',
  closeCamera: 'Закрити камеру',
  delete: 'Видалити',
  deleteFailed: 'Не вдалося видалити. Перевір інтернет і спробуй ще раз.',
  encrypted: 'Повідомлення шифруються на твоєму пристрої за відкритим стандартом MLS',
  hiddenUntilAccepted: 'Видно після прийняття',
  inviteRefusedBody: 'Сервер LUNKO каже, що цей чат належить комусь іншому. Чат не відкрито.',
  inviteRefusedTitle: (handle) => `Це запрошення не від @${handle}`,
  listFailed: 'Чати не завантажились',
  myQr: 'Мій QR',
  nameInfo:
    'LUNKO показує ім’я, лише коли сервер LUNKO підтвердив, що цей чат належить цьому імені. Імені з QR-коду чи повідомлення недостатньо.',
  nameInfoTitle: 'Чому немає імені',
  nameNotChecked: 'Ім’я не перевірено',
  newContact: 'Новий контакт',
  notInviteBody: 'Попроси друга відкрити Меню → Мій QR.',
  notInviteTitle: 'Це не запрошення LUNKO',
  openSettings: 'Відкрити налаштування',
  ownInviteBody: 'Покажи його другові — його телефон відкриє чат з тобою.',
  ownInviteTitle: 'Це твій власний QR',
  peopleEmptyTitle: 'Напиши другові',
  previewCard: 'Жива картка',
  previewReceipt: 'Квитанція',
  previewWallet: 'Адреса гаманця',
  previewWalletAsk: 'Просить адресу гаманця',
  wallet: {
    address: 'Адреса гаманця',
    askBody: (name) =>
      `Поділися адресою гаманця з ${name}. ${name} побачить її, а з нею — баланс і перекази цього гаманця в мережі Solana.`,
    askTitle: (name) => `${name} хоче надіслати тобі гроші`,
    askedByMe: 'Запит адреси гаманця надіслано',
    needsLink: 'Спершу прив’яжи гаманець до свого імені в Грошах.',
    openMoney: 'Відкрити Гроші',
    sendMoney: 'Надіслати гроші',
    share: 'Поділитися адресою',
    shared: 'Адресу надіслано',
    sharedByMe: (name) => `Адресу твого гаманця надіслано ${name}`,
    sharedTitle: (name) => `Адреса гаманця від ${name}`,
  },
  previewRequest: 'Запит на оплату',
  qrInfo:
    'Друг сканує його в LUNKO — і чат з тобою відкривається одразу. Діє тиждень. У ньому лише твоє @ім’я й адреса твоїх чатів. Телефон друга перевіряє ім’я на сервері LUNKO, перш ніж показати його.',
  qrInfoTitle: 'Про цей QR',
  qrLabel: (handle) => `QR-код @${handle}`,
  requestBody: 'Прийми запит, щоб відповісти. Фото, картки й запити на оплату видно після прийняття.',
  requestTitle: 'Ти ще не знаєш цю людину',
  requests: 'Запити',
  scanAgain: 'Сканувати ще',
  scanHint: 'Наведи камеру на QR друга',
  scanQr: 'Сканувати QR',
  shareLink: 'Поділитися посиланням',
  shareText: (link) => `Напиши мені в LUNKO: ${link}`,
  startChat: 'Почати чат',
  viaInvite: 'Чат за запрошенням',
  check: {
    asText: 'Як текст',
    hint: 'Спробуй SKR, NVDAx, SOL або встав адресу…',
    noMatch: 'Токен у Solana не знайдено',
    searching: 'Пошук…',
    sendCard: 'Картка',
    title: 'Перевірити токен у чаті',
    tokenizedStock: 'Токенізована акція',
  },
  moneyCommand: {
    addRecipient: 'Додай @ім’я прийнятого контакту, щоб надіслати кошти',
    buyAction: (asset) => `Купити ${asset}`,
    openCard: 'Відкрити',
    sellAction: (asset) => `Продати ${asset}`,
    sendAction: (asset, recipient) => `Надіслати ${asset} ${recipient}`,
    sendHereAction: (asset) => `Надіслати ${asset}`,
    supportedSendAssets: (assets) => `Переказ у чаті доступний для ${assets}`,
    title: 'Картка дії з чату',
    turnOnMoney: 'Увімкни Гроші, щоб відкрити картку переказу',
    turnOnSwap: 'Увімкни Обмін і акції, щоб відкрити картку',
    unknownRecipient: (handle) => `Спершу відкрий прийнятий чат із @${handle}`,
  },
}

export const CHATS_COPY: Record<SourceLanguage, ChatsCopy> = { en: EN, uk: UK }

const LANGUAGE_NAMES_UK: Record<string, string> = {
  ar: 'арабська',
  cs: 'чеська',
  de: 'німецька',
  en: 'англійська',
  es: 'іспанська',
  et: 'естонська',
  fr: 'французька',
  hi: 'гінді',
  id: 'індонезійська',
  it: 'італійська',
  ja: 'японська',
  ko: 'корейська',
  lt: 'литовська',
  lv: 'латиська',
  nl: 'нідерландська',
  pl: 'польська',
  pt: 'португальська',
  ro: 'румунська',
  ru: 'російська',
  sv: 'шведська',
  th: 'тайська',
  tr: 'турецька',
  uk: 'українська',
  vi: "в'єтнамська",
  zh: 'китайська',
}

/** A language's name in the app's language; English names come from the reader-language list. */
export function languageNameIn(lang: UiLanguage, code: string, english: (code: string) => string): string {
  if (lang === 'en') return english(code)
  const names: Record<string, string> = lang === 'uk' ? LANGUAGE_NAMES_UK : CATALOGS[lang].languageNames
  return names[code] ?? (lang === 'uk' ? code.toUpperCase() : english(code))
}
