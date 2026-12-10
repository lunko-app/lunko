import type { SourceLanguage } from '@/i18n/language'
import { plural } from '@/i18n/plural'

// The words of the Money tab (P-03, P-15). Money and network lines come from the claims register:
// non-custody (CLAIMS §6) and "Solana network only" for an address (CLAIMS §7).

export interface MoneyCopy {
  title: string
  myFunds: string
  fundsInfo: string
  connectTitle: string
  connectBody: string
  connect: string
  receive: string
  swap: string
  market: string
  marketAll: string
  activity: string
  activityHint: string
  activityEmpty: string
  activityFailed: string
  activityStale: string
  operation: string
  opSent: string
  opReceived: string
  opSwap: string
  otherToken: string
  amount: string
  statusDone: string
  statusFailed: string
  statusWaiting: string
  when: string
  status: string
  viewExplorer: string
  unknownDate: string
  refresh: string
  back: string
  wallet: string
  walletInfo: string
  address: string
  disconnect: string
  disconnecting: string
  disconnectFailed: string
  practice: string
  practiceInfo: string
  practiceNote: string
  /** The Practice money switch in Money and the Menu (S-15): its line when off and when on. */
  practiceHint: string
  practiceOnHint: string
  /** The one place the wallet's network name may stand (C-132): the person picks it in their wallet. */
  practiceSteps: string
  /** The one-tap switch under a request or receipt in practice money while the app runs on real money. */
  practiceTurnOn: string
  /** Turning practice money off first says what changes (F-10 (4)). */
  realTitle: string
  realBody: string
  realConfirm: string
  realKeep: string
  balanceStale: string
  balanceFailed: string
  tryAgain: string
  /** Tokens Edge does not price: counted under the list, never named (anyone can send one). */
  unpricedMore: (count: number) => string
  unpricedInfo: string
  receiveQr: string
  receiveTitle: string
  receiveBody: string
  solanaOnly: string
  shareAddress: string
  linked: (handle: string) => string
  linkTo: (handle: string) => string
  linkUnfinished: string
  linking: string
  linkInfo: string
  linkFailed: string
  linkClosed: string
  seekerShow: string
  seekerHide: string
  seekerChecking: string
  seekerInfo: string
  seekerNone: string
  seekerInUse: string
  seekerFailed: string
}

const EN: MoneyCopy = {
  activity: 'Activity',
  activityEmpty: 'No operations yet.',
  activityFailed: 'Activity did not load. Check the internet and try again.',
  activityHint: 'Payments and swaps of this wallet',
  activityStale: 'Last known activity.',
  back: 'Back',
  operation: 'Operation',
  opSent: 'Sent',
  opReceived: 'Received',
  opSwap: 'Swap',
  otherToken: 'another token',
  amount: 'Amount',
  refresh: 'Refresh',
  status: 'Status',
  statusDone: 'Done',
  statusFailed: 'Failed',
  statusWaiting: 'Waiting',
  unknownDate: 'Date unknown',
  viewExplorer: 'View in Solana Explorer',
  when: 'When',
  address: 'Address',
  balanceFailed: 'The balance did not load. Check the internet and try again.',
  balanceStale: 'Last known balance.',
  connect: 'Connect wallet',
  connectBody: 'To see your money, pay in chats and swap.',
  connectTitle: 'Connect your wallet',
  disconnect: 'Disconnect',
  disconnectFailed: 'Could not disconnect the wallet. Please try again in a moment.',
  disconnecting: 'Disconnecting…',
  fundsInfo: 'Non-custodial: keys stay in your wallet. We can’t move your money.',
  linkClosed: 'The wallet closed before it signed. Try again when it suits you.',
  linkFailed: 'Could not link the wallet. Please try again in a moment.',
  linkInfo: 'The wallet signs once. People who pay your requests then see that this address belongs to you.',
  linkTo: (handle) => `Link to @${handle}`,
  linkUnfinished: 'Wallet connected. Linking it to your name did not finish — try again from the wallet card.',
  linked: (handle) => `Linked to @${handle}`,
  linking: 'Waiting for the wallet…',
  market: 'Market',
  marketAll: 'All',
  myFunds: 'My money',
  practice: 'Practice money',
  practiceHint: 'Money with no real value, to try things out',
  practiceInfo: 'Practice money has no real value. Use it to try sending, requesting and paying without any risk.',
  practiceNote: 'Practice money · no real value',
  practiceOnHint: 'On',
  practiceSteps:
    'Practice money is SOL and USDC with no real value: try sending, requesting and paying without risk. There is no SKR here. Your wallet must use the same network: open your wallet’s settings, find the network and choose Devnet. When you go back to real money, set your wallet back to its main network.',
  practiceTurnOn: 'Turn on Practice money',
  realBody: 'Transfers cannot be undone. Set your wallet back to its main network too.',
  realConfirm: 'Switch to real money',
  realKeep: 'Keep practice money',
  realTitle: 'Next: real money',
  receive: 'Receive',
  receiveBody: 'Share this address with whoever pays you. The money arrives in your wallet.',
  receiveQr: 'QR code of your address',
  receiveTitle: 'Receive money',
  seekerChecking: 'Checking…',
  seekerFailed: 'Could not check the badge. Please try again in a moment.',
  seekerHide: 'Hide',
  seekerInUse: 'This Genesis Token already shows a badge on another account.',
  seekerInfo:
    'LUNKO checks the Seeker Genesis Token in this wallet and shows the badge next to your name. You can hide it at any time.',
  seekerNone: 'This wallet does not hold a Seeker Genesis Token, so there is no badge to show.',
  seekerShow: 'Show Seeker badge',
  shareAddress: 'Share address',
  solanaOnly: 'Solana network only. Funds sent on another network will not reach this address.',
  swap: 'Swap',
  title: 'Money',
  tryAgain: 'Try again',
  unpricedInfo: 'Anyone can send them. LUNKO doesn’t show their names.',
  unpricedMore: (count) => `${count} more ${plural('en', count, { one: 'token', other: 'tokens' })} without a price`,
  wallet: 'Wallet',
  walletInfo: 'Money sent to you arrives at this address.',
}

const UK: MoneyCopy = {
  activity: 'Активність',
  activityEmpty: 'Поки що операцій немає.',
  activityFailed: 'Активність не завантажилась. Перевір інтернет і спробуй ще раз.',
  activityHint: 'Платежі й обміни цього гаманця',
  activityStale: 'Остання відома активність.',
  back: 'Назад',
  operation: 'Операція',
  opSent: 'Надіслано',
  opReceived: 'Отримано',
  opSwap: 'Обмін',
  otherToken: 'інший токен',
  amount: 'Сума',
  refresh: 'Оновити',
  status: 'Стан',
  statusDone: 'Готово',
  statusFailed: 'Не вдалося',
  statusWaiting: 'Очікує',
  unknownDate: 'Дата невідома',
  viewExplorer: 'Переглянути в Solana Explorer',
  when: 'Коли',
  address: 'Адреса',
  balanceFailed: 'Баланс не завантажився. Перевір інтернет і спробуй ще раз.',
  balanceStale: 'Останній відомий баланс.',
  connect: 'Підключити гаманець',
  connectBody: 'Щоб бачити свої кошти, платити в чатах і обмінювати.',
  connectTitle: 'Підключи гаманець',
  disconnect: 'Відключити',
  disconnectFailed: 'Не вдалося відключити гаманець. Спробуй ще раз за хвилину.',
  disconnecting: 'Відключаю…',
  fundsInfo: 'Некастодіально: ключі лише у твоєму гаманці. Ми не можемо переказати твої гроші.',
  linkClosed: 'Гаманець закрився до підпису. Спробуй ще раз, коли буде зручно.',
  linkFailed: 'Не вдалося прив’язати гаманець. Спробуй ще раз за хвилину.',
  linkInfo: 'Гаманець підпише один раз. Тоді ті, хто оплачує твої запити, бачитимуть, що ця адреса — твоя.',
  linkTo: (handle) => `Прив’язати до @${handle}`,
  linkUnfinished: 'Гаманець підключено, але прив’язка до імені не завершилась — спробуй ще раз у картці гаманця.',
  linked: (handle) => `Прив’язано до @${handle}`,
  linking: 'Чекаю на гаманець…',
  market: 'Ринок',
  marketAll: 'Усе',
  myFunds: 'Мої кошти',
  practice: 'Тренувальні гроші',
  practiceHint: 'Гроші без справжньої вартості — щоб спробувати',
  practiceInfo:
    'Тренувальні гроші не мають справжньої вартості. На них можна спробувати надсилати, просити й платити без жодного ризику.',
  practiceNote: 'Тренувальні гроші · без справжньої вартості',
  practiceOnHint: 'Увімкнено',
  practiceSteps:
    'Тренувальні гроші — SOL і USDC без справжньої вартості: спробуй надсилати, просити й платити без ризику. SKR тут немає. Гаманець має працювати з тією ж мережею: відкрий налаштування гаманця, знайди мережу й обери Devnet. Коли повернешся до справжніх грошей, поверни гаманець на його основну мережу.',
  practiceTurnOn: 'Увімкнути Тренувальні гроші',
  realBody: 'Перекази не скасовуються. Поверни й гаманець на його основну мережу.',
  realConfirm: 'Перейти на справжні гроші',
  realKeep: 'Лишити тренувальні',
  realTitle: 'Далі — справжні гроші',
  receive: 'Отримати',
  receiveBody: 'Поділися цією адресою з тим, хто платить. Кошти прийдуть у твій гаманець.',
  receiveQr: 'QR-код твоєї адреси',
  receiveTitle: 'Отримати кошти',
  seekerChecking: 'Перевіряю…',
  seekerFailed: 'Не вдалося перевірити значок. Спробуй ще раз за хвилину.',
  seekerHide: 'Сховати',
  seekerInUse: 'Цей Genesis Token уже показує значок на іншому акаунті.',
  seekerInfo:
    'LUNKO перевіряє Seeker Genesis Token у цьому гаманці й показує значок біля твого імені. Сховати його можна будь-коли.',
  seekerNone: 'У цьому гаманці немає Seeker Genesis Token, тож значка немає.',
  seekerShow: 'Показати значок Seeker',
  shareAddress: 'Поділитися адресою',
  solanaOnly: 'Лише мережа Solana. З іншої мережі кошти на цю адресу не дійдуть.',
  swap: 'Обміняти',
  title: 'Гроші',
  tryAgain: 'Спробувати ще',
  unpricedInfo: 'Їх може надіслати будь-хто. LUNKO не показує їхніх назв.',
  unpricedMore: (count) =>
    `Ще ${count} ${plural('uk', count, { few: 'токени', many: 'токенів', one: 'токен', other: 'токена' })} без ціни`,
  wallet: 'Гаманець',
  walletInfo: 'Гроші, які тобі надсилають, приходять на цю адресу.',
}

export const MONEY_COPY: Record<SourceLanguage, MoneyCopy> = { en: EN, uk: UK }
