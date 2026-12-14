import type { ReportReason } from '@/features/chats/util/report'
import type { SourceLanguage } from '@/i18n/language'

// The words of blocking, reporting and account deletion. No technical text and no retention periods on these screens.

export interface SafetyCopy {
  back: string
  cancel: string
  more: string
  /** Stands for a person whose @name is not confirmed: "Block this person". */
  thisPerson: string
  /** Block. */
  block: string
  blockName: (name: string) => string
  blockTitle: (name: string) => string
  blockBody: string
  blocked: string
  blockedHint: string
  blockedEmpty: string
  blockedFailed: string
  unblock: string
  blockFailed: string
  /** Report. */
  report: string
  reportTitle: (name: string) => string
  reportWhy: string
  reasons: Record<ReportReason, string>
  reportWhich: string
  reportWhichHint: string
  reportNoMessages: string
  reportLimit: (max: number) => string
  reportAlsoBlock: (name: string) => string
  reportReview: string
  reportPreviewTitle: string
  reportPreviewBody: string
  reportPreviewReason: string
  reportPreviewNone: string
  reportFromThem: string
  reportFromMe: string
  reportSend: string
  reportSent: string
  reportSentBody: string
  reportSentAndBlocked: string
  /** Edge already keeps a report from this account about this person from the last 24 hours. */
  reportAlready: string
  reportBusy: string
  reportFailed: string
  reportInfoTitle: string
  reportInfo: string
  blockAndReport: string
  /** Account deletion. */
  deleteAccount: string
  deleteHint: string
  deleteTitle: string
  deleteWhat: string[]
  deleteKept: string
  deleteNoUndo: string
  deleteType: (handle: string) => string
  deleteTypeLabel: string
  deleteForever: string
  /** Without the network: the deletion offers to wipe only this phone, with a hold (the accepted line under it). */
  deleteOffline: string
  deleteOfflineLead: string
  deleting: string
  deleteFailed: string
  deleteNameInfoTitle: string
  deleteNameInfo: string
  checkConnection: string
  done: string
  close: string
}

const EN: SafetyCopy = {
  back: 'Back',
  block: 'Block',
  blockAndReport: 'Block and report',
  blockBody:
    'You will not see messages or new chats from this person, on any of your phones. They are not told. You can unblock them in Menu.',
  blockFailed: 'Could not block. Check your internet connection and try again.',
  blockName: (name) => `Block ${name}`,
  blockTitle: (name) => `Block ${name}?`,
  blocked: 'Blocked',
  blockedEmpty: 'You have not blocked anyone.',
  blockedFailed: 'The list did not load. Check your internet connection and try again.',
  blockedHint: 'People whose messages you do not see',
  cancel: 'Cancel',
  checkConnection: 'Check your internet connection and try again.',
  close: 'Close',
  deleteAccount: 'Delete account',
  deleteFailed: 'The account was not deleted. Check your internet connection and try again.',
  deleteForever: 'Delete for good',
  deleteOffline: 'Wipe this phone only',
  deleteOfflineLead: 'Your handle stays until you delete it with your recovery key.',
  deleteHint: 'Your @name, chats and keys',
  deleteKept: 'Your wallet and the money in it stay yours: LUNKO never holds them.',
  deleteNameInfo:
    'For a while after deletion nobody can take your @name, you included, so that nobody can pass themselves off as you. After that it is free again.',
  deleteNameInfoTitle: 'Your @name after deletion',
  deleteNoUndo: 'This cannot be undone.',
  deleteTitle: 'What happens',
  deleteType: (handle) => `Type @${handle} to confirm`,
  deleteTypeLabel: 'Your @name',
  deleteWhat: [
    'Your @name leaves LUNKO, and people can no longer find you by it.',
    'Your chats, contacts and keys are wiped from this phone.',
    'Your linked wallet is unlinked.',
  ],
  deleting: 'Deleting…',
  done: 'Done',
  more: 'More',
  thisPerson: 'this person',
  reasons: { abuse: 'Abuse', other: 'Something else', scam: 'Scam', spam: 'Spam' },
  report: 'Report',
  reportAlready: 'We already have your report about this person. You can send a new one later.',
  reportAlsoBlock: (name) => `Also block ${name}`,
  reportBusy: 'Too many reports today. Please try again tomorrow.',
  reportFailed: 'The report was not sent. Check your internet connection and try again.',
  reportFromMe: 'You',
  reportFromThem: 'Them',
  reportInfo:
    'Chats are encrypted, so LUNKO cannot read them. A report carries only the reason and the messages you mark, exactly as you see them before sending. The LUNKO team reads it.',
  reportInfoTitle: 'What a report sends',
  reportLimit: (max) => `Up to ${max} messages`,
  reportNoMessages: 'There are no messages in this chat on this phone. You can still send the reason.',
  reportPreviewBody: 'Only this goes to the LUNKO team. Nothing else leaves your phone.',
  reportPreviewNone: 'No messages marked',
  reportPreviewReason: 'Reason',
  reportPreviewTitle: 'This is what goes',
  reportReview: 'Review the report',
  reportSend: 'Send report',
  reportSent: 'Report sent',
  reportSentAndBlocked: "This person is blocked: you won't see their messages or new requests.",
  reportSentBody: 'Thank you. The LUNKO team reads every report.',
  reportTitle: (name) => `Report ${name}`,
  reportWhich: 'Messages to send',
  reportWhichHint: 'Tap the messages that show the problem.',
  reportWhy: 'What is wrong',
  unblock: 'Unblock',
}

const UK: SafetyCopy = {
  back: 'Назад',
  block: 'Заблокувати',
  blockAndReport: 'Заблокувати й поскаржитися',
  blockBody:
    'Ти не бачитимеш повідомлень і нових чатів від цієї людини на жодному своєму телефоні. Їй про це не скажуть. Розблокувати можна в Меню.',
  blockFailed: 'Не вдалося заблокувати. Перевір інтернет і спробуй ще раз.',
  blockName: (name) => `Заблокувати ${name}`,
  blockTitle: (name) => `Заблокувати ${name}?`,
  blocked: 'Заблоковані',
  blockedEmpty: 'Заблокованих людей немає.',
  blockedFailed: 'Список не завантажився. Перевір інтернет і спробуй ще раз.',
  blockedHint: 'Люди, чиїх повідомлень ти не бачиш',
  cancel: 'Скасувати',
  checkConnection: 'Перевір інтернет і спробуй ще раз.',
  close: 'Закрити',
  deleteAccount: 'Видалити обліковий запис',
  deleteFailed: 'Обліковий запис не видалено. Перевір інтернет і спробуй ще раз.',
  deleteForever: 'Видалити назавжди',
  deleteOffline: 'Стерти лише цей телефон',
  deleteOfflineLead: "@ім'я лишається, доки ти не видалиш його з ключем відновлення.",
  deleteHint: 'Твоє @ім’я, чати й ключі',
  deleteKept: 'Гаманець і гроші в ньому лишаються твоїми: LUNKO їх не тримає.',
  deleteNameInfo:
    'Після видалення твоє @ім’я якийсь час ніхто не зможе взяти, навіть ти, щоб ніхто не видав себе за тебе. Потім воно знову вільне.',
  deleteNameInfoTitle: 'Твоє @ім’я після видалення',
  deleteNoUndo: 'Цю дію не можна скасувати.',
  deleteTitle: 'Що станеться',
  deleteType: (handle) => `Введи @${handle}, щоб підтвердити`,
  deleteTypeLabel: 'Твоє @ім’я',
  deleteWhat: [
    'Твоє @ім’я зникне з LUNKO, і за ним тебе більше не знайдуть.',
    'Чати, контакти й ключі зітруться з цього телефона.',
    'Прив’язаний гаманець відв’яжеться.',
  ],
  deleting: 'Видаляємо…',
  done: 'Готово',
  more: 'Ще',
  thisPerson: 'цю людину',
  reasons: { abuse: 'Образи', other: 'Інше', scam: 'Шахрайство', spam: 'Спам' },
  report: 'Поскаржитися',
  reportAlready: 'Твою скаргу на цю людину вже отримано. Нову можна надіслати пізніше.',
  reportAlsoBlock: (name) => `Заблокувати ${name}`,
  reportBusy: 'Забагато скарг за сьогодні. Спробуй завтра.',
  reportFailed: 'Скаргу не надіслано. Перевір інтернет і спробуй ще раз.',
  reportFromMe: 'Ти',
  reportFromThem: 'Співрозмовник',
  reportInfo:
    'Чати зашифровані, тож LUNKO їх не читає. Скарга несе лише причину й позначені тобою повідомлення — саме такі, як ти бачиш їх перед надсиланням. Її читає команда LUNKO.',
  reportInfoTitle: 'Що надсилає скарга',
  reportLimit: (max) => `До ${max} повідомлень`,
  reportNoMessages: 'На цьому телефоні в чаті немає повідомлень. Причину можна надіслати й так.',
  reportPreviewBody: 'Команді LUNKO піде лише це. Більше нічого з телефона не вийде.',
  reportPreviewNone: 'Повідомлень не позначено',
  reportPreviewReason: 'Причина',
  reportPreviewTitle: 'Ось що піде',
  reportReview: 'Переглянути скаргу',
  reportSend: 'Надіслати скаргу',
  reportSent: 'Скаргу надіслано',
  reportSentAndBlocked: 'Цю людину заблоковано: її повідомлень і нових запитів ти більше не побачиш.',
  reportSentBody: 'Дякуємо. Команда LUNKO читає кожну скаргу.',
  reportTitle: (name) => `Скарга на ${name}`,
  reportWhich: 'Які повідомлення надіслати',
  reportWhichHint: 'Торкнися повідомлень, які показують проблему.',
  reportWhy: 'Що сталося',
  unblock: 'Розблокувати',
}

export const SAFETY_COPY: Record<SourceLanguage, SafetyCopy> = { en: EN, uk: UK }
