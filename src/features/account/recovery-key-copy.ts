import type { SourceLanguage } from '@/i18n/languages'

// The words of the recovery key of 1.3.0: the key after sign-up, the move from the old key in Menu, the check of
// two groups, the fingerprint, the key's Menu screen, and a new phone by the key. Plain words only: no network,
// identity or library names; what needs explaining sits under (i).

export interface RecoveryKeyCopy {
  /** The key on view. */
  keyTitle: string
  keyLead: (handle: string) => string
  /** Under (i): who keeps the key, what it can and cannot do. */
  keyInfo: string
  written: string
  /** The check of two groups the person wrote down. */
  checkTitle: string
  checkLead: (first: number, second: number) => string
  groupLabel: (group: number) => string
  groupWrong: (group: number) => string
  showAgain: string
  /** Keeping the key behind the fingerprint. */
  fingerprint: string
  fingerprintInfo: string
  fingerprintPrompt: string
  done: string
  working: string
  /** The end of the move. */
  movedTitle: string
  movedLead: string
  continue: string
  retry: string
  offline: string
  later: string
  failed: string
  /** The move's card in Menu and the offer after a restore with the old key. */
  moveTitle: string
  moveLead: string
  moveInfo: string
  moveStart: string
  notNow: string
  /** The key's Menu screen once the account has the key. */
  setLead: string
  onlyWritten: string
  check: string
  checkKeyLead: string
  checkMatch: string
  checkOther: string
  checkOld: string
  checkBad: string
  replace: string
  replaceLead: string
  enterCurrent: string
  saveUnderFingerprint: string
  fingerprintSaved: string
  fingerprintGone: string
  cancelled: string
  /** «I already have an account» with the key. */
  restoreLead: string
  codeLabel: string
  codeHint: string
  handleForOld: string
  handleNeeded: string
  notHeld: string
  noAccount: string
  movedCode: string
  restoredTitle: string
  /** Under the title: what a phone back by the key holds, and how the people come back. */
  restoredLead: string
  restoredRequests: string
  revokeOthers: (count: number) => string
  revokeInfo: string
  revoking: string
}

const EN: RecoveryKeyCopy = {
  cancelled: 'Nothing changed.',
  check: 'Check the key',
  checkBad: 'The key has a typo. Check each group.',
  checkKeyLead: 'Enter your recovery key to make sure what you wrote is right.',
  checkLead: (first, second) => `Enter groups ${first} and ${second} from what you wrote.`,
  checkMatch: 'That’s your key.',
  checkOld: 'That’s the old key, and it no longer works. Enter the new one: 28 characters.',
  checkOther: 'That’s not your key. Check each group.',
  checkTitle: 'Check what you wrote',
  codeHint: '28 characters; spaces and case don’t matter',
  codeLabel: 'Recovery key',
  continue: 'Continue',
  done: 'Done',
  enterCurrent: 'Enter your current key',
  failed: 'Something went wrong. Try again.',
  fingerprint: 'Keep the key behind my fingerprint',
  fingerprintGone: 'The fingerprints on this phone changed, so the saved key is gone. Enter it from what you wrote.',
  fingerprintInfo:
    'The phone keeps the key so that only a fingerprint opens it: showing it, replacing it or revoking a device takes one touch. If someone adds a new fingerprint to the phone, the saved key is gone and LUNKO asks you to enter it again. Anyone whose fingerprint is on this phone can open it.',
  fingerprintPrompt: 'LUNKO recovery key',
  fingerprintSaved: 'The key is kept behind your fingerprint.',
  groupLabel: (group) => `Group ${group}`,
  groupWrong: (group) => `Group ${group} doesn’t match. Look at what you wrote again.`,
  handleForOld: 'This key also needs your @name.',
  handleNeeded: 'This account was deleted, and its @name is waiting for you. Enter your @name.',
  keyInfo:
    'Only you keep this key: LUNKO doesn’t store it and can’t restore it. Whoever has it can bring your account back and revoke your devices. It gives no access to money: that stays in your wallet.',
  keyLead: (handle) => `Write it down on paper or in a password manager. It brings @${handle} back on a new phone.`,
  keyTitle: 'Your recovery key',
  later: 'Can’t finish right now. Try again in a minute.',
  moveInfo:
    'Until you confirm you wrote the new key down, the current one keeps working. After that, the current one stops working everywhere.',
  moveLead:
    'Right now your recovery key is kept in this phone. The new key is only yours, and it can revoke a lost phone.',
  moveStart: 'Create a new key',
  moveTitle: 'New recovery key',
  movedCode: 'This key was replaced with a new one. Enter the new key: 28 characters.',
  movedLead: 'Only the new key brings your account back now. You can destroy the old one.',
  movedTitle: 'Done: the old key no longer works',
  noAccount: 'No account has this key. Check each group.',
  notHeld: 'This key keeps another @name. Check the @name.',
  notNow: 'Later',
  offline: 'No internet. Try again when you’re online.',
  onlyWritten: 'The key is only in what you wrote down.',
  replace: 'Replace the key',
  replaceLead: 'A new key replaces the current one. The current one stops working.',
  restoreLead: 'Enter your recovery key.',
  restoredLead: "Earlier messages don't move to this phone.",
  restoredRequests: 'People you know show up in Requests first. Accept, and the chat carries on where it was.',
  restoredTitle: 'Your account is back',
  retry: 'Try again',
  revokeInfo:
    'A revoked device stops getting new messages within seconds, 10 minutes at the latest. What’s already on it stays there.',
  revokeOthers: (count) => `Revoke other devices (${count})`,
  revoking: 'Revoking…',
  saveUnderFingerprint: 'Keep behind fingerprint',
  setLead: 'Your recovery key brings your account back on a new phone and revokes lost ones.',
  showAgain: 'Show the key again',
  working: 'Setting up the key…',
  written: 'I’ve written it down',
}

const UK: RecoveryKeyCopy = {
  cancelled: 'Нічого не змінено.',
  check: 'Перевірити ключ',
  checkBad: 'У ключі помилка. Звір кожну групу.',
  checkKeyLead: 'Введи ключ відновлення, щоб переконатися, що запис правильний.',
  checkLead: (first, second) => `Введи групи ${first} і ${second} зі свого запису.`,
  checkMatch: 'Це твій ключ.',
  checkOld: 'Це старий ключ, він уже не діє. Введи новий — 28 знаків.',
  checkOther: 'Це не твій ключ. Звір кожну групу.',
  checkTitle: 'Перевір запис',
  codeHint: '28 знаків; пробіли й регістр не важливі',
  codeLabel: 'Ключ відновлення',
  continue: 'Продовжити',
  done: 'Готово',
  enterCurrent: 'Введи теперішній ключ',
  failed: 'Щось пішло не так. Спробуй ще раз.',
  fingerprint: 'Зберегти ключ під відбитком',
  fingerprintGone: 'Відбитки в телефоні змінилися, тож збережений ключ зник. Введи його зі свого запису.',
  fingerprintInfo:
    'Телефон збереже ключ так, що відкрити його можна лише відбитком: показати, замінити ключ чи відкликати пристрій — один дотик. Хтось додасть у телефон новий відбиток — збережений ключ зникне, і LUNKO попросить ввести його знову. Відкрити ключ може кожен, чий відбиток є в цьому телефоні.',
  fingerprintPrompt: 'Ключ відновлення LUNKO',
  fingerprintSaved: 'Ключ збережено під відбитком.',
  groupLabel: (group) => `Група ${group}`,
  groupWrong: (group) => `Група ${group} не збігається. Подивись на запис ще раз.`,
  handleForOld: 'Для цього ключа потрібне ще @ім’я.',
  handleNeeded: 'Цей обліковий запис видалено, а @ім’я чекає на тебе. Введи своє @ім’я.',
  keyInfo:
    'Цей ключ є лише в тебе: LUNKO його не зберігає й не відновить. Хто має ключ, може повернути твій обліковий запис і відкликати твої пристрої. Грошей ключ не дає: вони в твоєму гаманці.',
  keyLead: (handle) => `Запиши його на папері чи в менеджері паролів. Він поверне @${handle} на новому телефоні.`,
  keyTitle: 'Твій ключ відновлення',
  later: 'Зараз не можу закінчити. Спробуй за хвилину.',
  moveInfo: 'Доки ти не підтвердиш запис нового ключа, теперішній діє. Після цього теперішній перестає діяти скрізь.',
  moveLead:
    'Зараз ключ відновлення збережено в цьому телефоні. Новий ключ буде лише в тебе, і з ним можна відкликати загублений телефон.',
  moveStart: 'Створити новий ключ',
  moveTitle: 'Новий ключ відновлення',
  movedCode: 'Цей ключ уже замінено новим. Введи новий ключ — 28 знаків.',
  movedLead: 'Тепер обліковий запис повертає лише новий ключ. Старий запис можна знищити.',
  movedTitle: 'Готово: старий ключ більше не діє',
  noAccount: 'Немає облікового запису з цим ключем. Звір кожну групу.',
  notHeld: 'Цей ключ тримає інше @ім’я. Перевір @ім’я.',
  notNow: 'Пізніше',
  offline: 'Немає інтернету. Спробуй ще раз, коли з’явиться мережа.',
  onlyWritten: 'Ключ є лише у твоєму записі.',
  replace: 'Замінити ключ',
  replaceLead: 'Новий ключ замінить теперішній. Теперішній перестане діяти.',
  restoreLead: 'Введи свій ключ відновлення.',
  restoredLead: 'Старі повідомлення на цей телефон не переходять.',
  restoredRequests: "Знайомі спершу з'являться в «Запитах». Прийми — і розмова піде далі в тому самому чаті.",
  restoredTitle: 'Обліковий запис повернуто',
  retry: 'Спробувати ще раз',
  revokeInfo:
    'Відкликаний пристрій перестає отримувати нові повідомлення за кілька секунд, щонайпізніше — за 10 хвилин. Те, що вже на ньому, там і лишається.',
  revokeOthers: (count) => `Відкликати інші пристрої (${count})`,
  revoking: 'Відкликаю…',
  saveUnderFingerprint: 'Зберегти під відбитком',
  setLead: 'Ключ відновлення повертає обліковий запис на новому телефоні й відкликає загублені.',
  showAgain: 'Показати ключ ще раз',
  working: 'Готую ключ…',
  written: 'Ключ записано',
}

export const RECOVERY_KEY_COPY: Record<SourceLanguage, RecoveryKeyCopy> = { en: EN, uk: UK }
