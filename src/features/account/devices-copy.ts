import type { DeviceState } from '@/features/account/util/own-device-list'

// «Menu → Devices». Plain words only: no keys, installations or servers on
// screen; what needs explaining sits under ⓘ.

export interface DevicesCopy {
  title: string
  menuHint: string
  infoTitle: string
  info: string
  thisPhone: string
  unnamed: string
  states: Record<DeviceState, string>
  added(date: string): string
  revoke: string
  closeWithKey: string
  revokeLead: string
  wipedLead: string
  enterCodeLead: string
  needKeyTitle: string
  needKeyLead: string
  needKeyAction: string
  revoking: string
  offline: string
  later: string
  failed: string
  /** The list did not load (not a revoke that failed). */
  loadFailed: string
  /** This device's own key was revoked: Edge answers `401 device_revoked`. */
  revokedHere: string
  retry: string
  cancelled: string
  close: string
  fingerprintPrompt: string
}

export const DEVICES_COPY: { en: DevicesCopy; uk: DevicesCopy } = {
  en: {
    added: (date) => `Added ${date}`,
    cancelled: 'Cancelled. Nothing changed.',
    close: 'Close',
    closeWithKey: 'Close with the key',
    enterCodeLead: 'Enter your recovery key to revoke this device.',
    failed: 'The device was not revoked. Try again.',
    fingerprintPrompt: 'Confirm it is you',
    info: 'Your account is open on these devices. Only your recovery key revokes one. After that, new messages stop reaching it within seconds, 10 minutes at the latest; what is already on it stays there.',
    infoTitle: 'Devices',
    later: 'LUNKO is busy right now. Try again in a minute.',
    loadFailed: 'The list did not load. Try again.',
    menuHint: 'Where your account is open',
    needKeyAction: 'Make a new key',
    needKeyLead: 'To revoke a device, first make a new recovery key.',
    needKeyTitle: 'New recovery key',
    offline: 'No connection. Check the internet and try again.',
    retry: 'Try again',
    revoke: 'Revoke',
    revokeLead: 'It stops getting new messages within seconds, 10 minutes at the latest.',
    revokedHere:
      'This device was revoked with your recovery key. New messages no longer come here; what is already here stays.',
    revoking: 'Revoking…',
    states: {
      active: 'Active',
      connecting: 'Connecting…',
      revoked: 'Revoked',
      revoking: 'Revoking…',
      wiped: 'Wiped on that device',
    },
    thisPhone: 'This phone',
    title: 'Devices',
    unnamed: 'New device',
    wipedLead: 'That device wiped itself. Close its place with your recovery key.',
  },
  uk: {
    added: (date) => `Додано ${date}`,
    cancelled: 'Скасовано. Нічого не змінилося.',
    close: 'Закрити',
    closeWithKey: 'Закрити ключем',
    enterCodeLead: 'Введи ключ відновлення, щоб відкликати цей пристрій.',
    failed: 'Пристрій не відкликано. Спробуй ще раз.',
    fingerprintPrompt: 'Підтверди, що це ти',
    info: 'На цих пристроях відкрито твій обліковий запис. Відкликати пристрій може лише ключ відновлення. Після цього нові повідомлення перестають приходити на нього за кілька секунд, щонайпізніше — за 10 хвилин; те, що вже на ньому, там і лишається.',
    infoTitle: 'Пристрої',
    later: 'LUNKO зараз зайнятий. Спробуй за хвилину.',
    loadFailed: 'Список не завантажився. Спробуй ще раз.',
    menuHint: 'Де відкрито твій обліковий запис',
    needKeyAction: 'Створити новий ключ',
    needKeyLead: 'Щоб відкликати пристрій, спершу створи новий ключ відновлення.',
    needKeyTitle: 'Новий ключ відновлення',
    offline: 'Немає зв’язку. Перевір інтернет і спробуй ще раз.',
    retry: 'Спробувати ще раз',
    revoke: 'Відкликати',
    revokeLead: 'Він перестане отримувати нові повідомлення за кілька секунд, щонайпізніше — за 10 хвилин.',
    revokedHere:
      'Цей пристрій відкликано ключем відновлення. Нові повідомлення сюди вже не приходять; те, що вже тут, лишається.',
    revoking: 'Відкликаю…',
    states: {
      active: 'Активний',
      connecting: 'Підключається…',
      revoked: 'Відкликано',
      revoking: 'Відкликаю…',
      wiped: 'Стерто на тому пристрої',
    },
    thisPhone: 'Цей телефон',
    title: 'Пристрої',
    unnamed: 'Новий пристрій',
    wipedLead: 'Той пристрій стер себе сам. Закрий його місце ключем відновлення.',
  },
}
