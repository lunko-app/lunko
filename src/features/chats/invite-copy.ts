import type { UiLanguage } from '@/i18n/language'

// The words of «Invite to LUNKO»: the button in Chats and Menu, the sheet with its ways to send
// the link, one person from the contacts, and an invite that waited through install and sign-in.

export interface InviteCopy {
  /** The tinted button at the top of Chats. */
  invite: string
  /** The main action of an empty Chats and the first row of Menu. */
  inviteFriend: string
  inviteFriendHint: string
  /** The sheet. */
  title: string
  infoTitle: string
  info: string
  previewTitle: string
  previewHint: string
  sms: string
  email: string
  copy: string
  qr: string
  more: string
  copied: string
  emailSubject: string
  notReady: string
  tryAgain: string
  pickContact: string
  /** One person from the contacts. */
  message: string
  sendSms: string
  sendWhatsApp: string
  phoneType: { mobile: string; home: string; work: string }
  /** An invite that waited: before sign-in, and after an install from the invite page. */
  waiting: string
  invitedTitle: string
  invitedOpen: string
  notNow: string
  missingTitle: string
  missingBody: string
  gotIt: string
  /** The question before a chat from a link starts. */
  nameChecked: string
  /** The one line under the question: the @name the other person will see. */
  seenAs: (me: string) => string
}

const EN: InviteCopy = {
  copied: 'Link copied',
  copy: 'Copy',
  email: 'Email',
  emailSubject: 'An invitation to LUNKO',
  gotIt: 'Got it',
  info: 'For seven days the link opens a chat at once; after that it arrives as a request you accept yourself. A friend without LUNKO lands on our page and can install the app. The link holds only your @name and the address of your chats. LUNKO does not read your contacts.',
  infoTitle: 'How an invite works',
  invite: 'Invite',
  invitedOpen: 'Open invitation',
  invitedTitle: 'Were you invited?',
  inviteFriend: 'Invite a friend',
  inviteFriendHint: 'A link, a QR code or a contact',
  message: 'Message',
  missingBody: 'Tap the link in your messenger again.',
  missingTitle: 'No invitation found',
  more: 'More',
  nameChecked: 'Name verified',
  notNow: 'Not now',
  notReady: 'The link is not ready',
  phoneType: { home: 'Home', mobile: 'Mobile', work: 'Work' },
  pickContact: 'Choose a contact',
  previewHint: 'How your friend will see it',
  previewTitle: 'Invitation to LUNKO',
  qr: 'QR code',
  seenAs: (me) => `They will see you as @${me}`,
  sendSms: 'Send SMS',
  sendWhatsApp: 'Send on WhatsApp',
  sms: 'SMS',
  title: 'Invite to LUNKO',
  tryAgain: 'Try again',
  waiting: 'A friend’s invitation is waiting',
}

const UK: InviteCopy = {
  copied: 'Посилання скопійовано',
  copy: 'Копіювати',
  email: 'Пошта',
  emailSubject: 'Запрошення в LUNKO',
  gotIt: 'Зрозуміло',
  info: 'Сім днів посилання відкриває чат одразу, далі воно приходить запитом, який ти приймаєш сам. Хто ще без LUNKO, потрапить на нашу сторінку й зможе встановити застосунок. У посиланні лише твоє @ім’я й адреса твоїх чатів. Контакти LUNKO не читає.',
  infoTitle: 'Як працює запрошення',
  invite: 'Запросити',
  invitedOpen: 'Відкрити запрошення',
  invitedTitle: 'Тебе запросили?',
  inviteFriend: 'Запросити друга',
  inviteFriendHint: 'Посилання, QR або контакт',
  message: 'Повідомлення',
  missingBody: 'Торкнись посилання в месенджері ще раз.',
  missingTitle: 'Запрошення не знайдено',
  more: 'Ще',
  nameChecked: 'Ім’я перевірено',
  notNow: 'Не зараз',
  notReady: 'Посилання не готове',
  phoneType: { home: 'Домашній', mobile: 'Мобільний', work: 'Робочий' },
  pickContact: 'Обрати з контактів',
  previewHint: 'Так його побачить друг',
  previewTitle: 'Запрошення в LUNKO',
  qr: 'QR-код',
  seenAs: (me) => `Побачить тебе як @${me}`,
  sendSms: 'Надіслати SMS',
  sendWhatsApp: 'Надіслати у WhatsApp',
  sms: 'SMS',
  title: 'Запросити в LUNKO',
  tryAgain: 'Спробувати ще',
  waiting: 'Запрошення від друга чекає',
}

export const INVITE_COPY: Record<UiLanguage, InviteCopy> = { en: EN, uk: UK }
