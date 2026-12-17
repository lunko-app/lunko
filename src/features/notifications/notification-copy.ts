import type { SourceLanguage } from '@/i18n/languages'
export interface NotificationCopy {
  title: string
  ask: string
  info: string
  enable: string
  cancel: string
  message: string
  request: string
  /** The name of the quiet Android channel for chat requests; the alerts channel is named by `title`. */
  requestsChannel: string
  permission: string
  unavailable: string
  failed: string
  removing: string
}
export const NOTIFICATION_COPY: Record<SourceLanguage, NotificationCopy> = {
  en: {
    title: 'Message alerts',
    ask: 'Turn on notifications?',
    info: 'Google receives an empty signal and can see your IP address, installation ID and delivery times. Message text and names stay out of the signal.',
    enable: 'Turn on',
    cancel: 'Cancel',
    message: 'New message',
    request: 'New chat request',
    requestsChannel: 'Chat requests',
    permission: 'Allow notifications in your phone settings.',
    unavailable: 'Notifications are unavailable on this phone.',
    failed: 'Couldn’t turn on notifications. Check your connection and try again.',
    removing: 'Alerts are off. Connect to finish turning them off.',
  },
  uk: {
    title: 'Сповіщення про повідомлення',
    ask: 'Увімкнути сповіщення?',
    info: 'Google отримує порожній сигнал і бачить IP-адресу, номер установки й час доставки. Тексту повідомлення та імен у сигналі немає.',
    enable: 'Увімкнути',
    cancel: 'Скасувати',
    message: 'Нове повідомлення',
    request: 'Новий запит на чат',
    requestsChannel: 'Запити на чат',
    permission: 'Дозволь сповіщення в налаштуваннях телефона.',
    unavailable: 'На цьому телефоні сповіщення недоступні.',
    failed: 'Не вдалося ввімкнути сповіщення. Перевір з’єднання та спробуй ще раз.',
    removing: 'Сповіщення вимкнено. Під’єднайся до інтернету, щоб завершити вимкнення.',
  },
}
