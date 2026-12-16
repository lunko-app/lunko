// Joining an account by QR: on the new device and on
// the device that scans. Device kinds are product names (link-qr.ts) and stay as they are in every language.

export interface LinkCopy {
  /** New device. */
  linkEntry: string
  linkTitle: string
  linkLead: string
  linkInfo: string
  qrLabel: string
  validFor(time: string): string
  joining: string
  /** Device of the account. */
  connect: string
  connectTitle(kind: string): string
  connectLead: string
  connectAction: string
  connecting: string
  connected(kind: string): string
  expired: string
  notLinkQr: string
  /** Both. */
  offline: string
  later: string
  failed: string
  notFinished: string
  retry: string
  cancel: string
  fingerprintPrompt: string
}

export const LINK_COPY: { en: LinkCopy; uk: LinkCopy } = {
  en: {
    cancel: 'Cancel',
    connect: 'Connect a device',
    connectAction: 'Connect',
    connectLead: 'It will see new messages in all your chats.',
    connectTitle: (kind) => `Connect “${kind}”?`,
    connected: (kind) => `“${kind}” is connected.`,
    connecting: 'Connecting…',
    expired: 'This code has run out. Show a new one on that device.',
    failed: 'The device was not connected. Try again.',
    fingerprintPrompt: 'Confirm it is you',
    joining: 'Connecting…',
    later: 'LUNKO is busy right now. Try again in a minute.',
    linkEntry: 'Connect to my phone',
    linkInfo: 'The code lives two minutes and works once. Only the LUNKO camera on your phone reads it.',
    linkLead: 'On your phone with LUNKO, open Menu → Devices → Connect a device and point the camera at this code.',
    linkTitle: 'Connect to your phone',
    notFinished: 'Your phone did not finish connecting this device. Try again.',
    notLinkQr: 'This is not a LUNKO device code.',
    offline: 'No connection. Check the internet and try again.',
    qrLabel: 'Code to connect this device',
    retry: 'Try again',
    validFor: (time) => `The code works for ${time} more`,
  },
  uk: {
    cancel: 'Скасувати',
    connect: 'Підключити пристрій',
    connectAction: 'Підключити',
    connectLead: 'Він бачитиме нові повідомлення в усіх твоїх чатах.',
    connectTitle: (kind) => `Підключити «${kind}»?`,
    connected: (kind) => `«${kind}» підключено.`,
    connecting: 'Підключаю…',
    expired: 'Цей код уже не діє. Покажи новий на тому пристрої.',
    failed: 'Пристрій не підключено. Спробуй ще раз.',
    fingerprintPrompt: 'Підтверди, що це ти',
    joining: 'Підключаю…',
    later: 'LUNKO зараз зайнятий. Спробуй за хвилину.',
    linkEntry: 'Підключити до свого телефона',
    linkInfo: 'Код живе дві хвилини й діє один раз. Прочитати його може лише камера LUNKO на твоєму телефоні.',
    linkLead: 'На своєму телефоні з LUNKO відкрий Меню → Пристрої → Підключити пристрій і наведи камеру на цей код.',
    linkTitle: 'Підключити до телефона',
    notFinished: 'Твій телефон не завершив підключення. Спробуй ще раз.',
    notLinkQr: 'Це не код підключення LUNKO.',
    offline: 'Немає зв’язку. Перевір інтернет і спробуй ще раз.',
    qrLabel: 'Код для підключення цього пристрою',
    retry: 'Спробувати ще раз',
    validFor: (time) => `Код діє ще ${time}`,
  },
}
