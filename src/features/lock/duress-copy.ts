import type { SourceLanguage } from '@/i18n/languages'

// The words of the duress PIN (Menu › App lock › Duress PIN): what it wipes, what stays, the recovery key check
// and choosing the code. The lines about data and the wallet (`lead`, `goes`, `stays`, `noReturn`, `looks`,
// `walletInfo`, `bioRisk`) are the accepted public lines, word for word. Never «forever» or «without a trace».

export interface DuressCopy {
  row: string
  stateOff: string
  stateOn: string
  lead: string
  goesTitle: string
  goes: string
  staysTitle: string
  stays: string
  noReturn: string
  looks: string
  /** Without a saved recovery key. */
  needKey: string
  showKey: string
  checkTitle: string
  checkLead: (a: number, b: number) => string
  /** The label of one group's field, for a screen reader. */
  groupLabel: (n: number) => string
  check: string
  checkWrong: string
  create: string
  enterTitle: string
  repeatTitle: string
  tooClose: string
  bioNote: string
  /** Under (i) next to the fingerprint: the accepted line. */
  bioRisk: string
  done: string
  remove: string
  /** Under (i) next to what it wipes: the accepted line. */
  walletInfo: string
}

const EN: DuressCopy = {
  bioNote: 'A fingerprint never wipes anything — only the duress PIN does.',
  bioRisk: 'With fingerprint on, LUNKO opens with your finger. If you fear being forced, use only your PIN.',
  check: 'Check',
  checkLead: (a, b) => `Enter groups ${a} and ${b} from your copy of the key.`,
  checkTitle: 'Check your recovery key',
  checkWrong: "The groups didn't match. Compare with your copy.",
  create: 'Set a duress PIN',
  done: 'Duress PIN set',
  enterTitle: 'Choose a 6-digit duress PIN',
  goes: "Chats and messages, Saved, LUNKO's photos and settings, the wallet connection.",
  goesTitle: 'What it wipes',
  groupLabel: (n) => `Group ${n}`,
  lead: "A separate code wipes LUNKO's data on this phone. Use it if someone forces you to open LUNKO.",
  looks: 'Afterwards LUNKO opens as if just installed.',
  needKey: "Save your recovery key first: without it you can't get your handle back after a wipe.",
  noReturn: "Earlier messages won't come back.",
  remove: 'Turn off duress PIN',
  repeatTitle: 'Repeat your duress PIN',
  row: 'Duress PIN',
  showKey: 'Show key',
  stateOff: 'Off',
  stateOn: 'On',
  stays:
    "A wipe doesn't touch your wallet or the money in it. Your recovery key brings your handle back. Copies of messages your contacts have stay with them.",
  staysTitle: 'What stays',
  tooClose: 'Your duress PIN is too close to your PIN: you could type it by accident. Pick other digits.',
  walletInfo: 'Your wallet may still list LUNKO among connected apps. You can remove it in the wallet.',
}

const UK: DuressCopy = {
  bioNote: 'Відбиток ніколи не стирає — лише тривожний PIN.',
  bioRisk: 'З увімкненим відбитком LUNKO відкривається пальцем. Якщо боїшся примусу, тримай лише PIN.',
  check: 'Перевірити',
  checkLead: (a, b) => `Введи групи ${a} і ${b} зі своєї копії ключа.`,
  checkTitle: 'Перевір ключ відновлення',
  checkWrong: 'Групи не збіглися. Звір зі своєю копією.',
  create: 'Задати тривожний PIN',
  done: 'Тривожний PIN задано',
  enterTitle: 'Придумай тривожний PIN із 6 цифр',
  goes: 'Чати й повідомлення, «Збережене», фото й налаштування LUNKO, підключення гаманця.',
  goesTitle: 'Що зітре',
  groupLabel: (n) => `Група ${n}`,
  lead: 'Окремий код стирає дані LUNKO на цьому телефоні. Знадобиться, якщо тебе змушують відкрити LUNKO.',
  looks: 'Після стирання LUNKO відкривається як щойно встановлений.',
  needKey: "Спершу збережи ключ відновлення: без нього після стирання @ім'я не повернути.",
  noReturn: 'Старі повідомлення не повернуться.',
  remove: 'Вимкнути тривожний PIN',
  repeatTitle: 'Повтори тривожний PIN',
  row: 'Тривожний PIN',
  showKey: 'Показати ключ',
  stateOff: 'Вимкнено',
  stateOn: 'Увімкнено',
  stays:
    "Стирання не торкається твого гаманця й грошей у ньому. @ім'я повертає ключ відновлення. Копії повідомлень у співрозмовників лишаються.",
  staysTitle: 'Що лишиться',
  tooClose: 'Тривожний PIN надто схожий на PIN: так його можна набрати випадково. Візьми інші цифри.',
  walletInfo:
    'Гаманець може й далі показувати LUNKO серед підключених застосунків. Прибрати його можна в самому гаманці.',
}

export const DURESS_COPY: Record<SourceLanguage, DuressCopy> = { en: EN, uk: UK }
