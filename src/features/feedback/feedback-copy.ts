import type { FeedbackKind } from '@/features/feedback/util/feedback'
import type { SourceLanguage } from '@/i18n/language'

// The words of feedback to the LUNKO team (DECISIONS P-24): the Menu row, the form, the sheet that
// shows what goes, and the answers after sending. No technical text (B-09); one fact once, and every
// explanation under ⓘ: the face of each block keeps at most one small line.

export interface FeedbackCopy {
  /** The Menu row. */
  menu: string
  menuHint: string
  /** The form. */
  title: string
  back: string
  kindLabel: string
  kinds: Record<FeedbackKind, string>
  /** The text field asks the question of the kind picked; `promptAny` before a kind is picked. */
  prompts: Record<FeedbackKind, string>
  promptAny: string
  shots: string
  /** "2 of 3": how many screenshots are added, of how many. */
  shotsCount: (count: number, max: number) => string
  addShot: string
  removeShot: string
  shotFailed: string
  review: string
  infoTitle: string
  info: string
  /** The sheet: this is what goes. */
  previewTitle: string
  /** The switch that lets the team answer: it names the @name that then goes. */
  reply: (handle: string) => string
  send: string
  /** After sending. */
  sent: string
  sentBody: string
  done: string
  /** Five a day from one account, or too many from everyone today. */
  busy: string
  /** The team's chat cannot be reached right now. */
  unavailable: string
  failed: string
}

const EN: FeedbackCopy = {
  addShot: 'Add',
  back: 'Back',
  busy: 'That is enough feedback for today. Please send more tomorrow.',
  done: 'Done',
  failed: 'The feedback was not sent. Check your internet connection and try again.',
  info: 'Feedback goes to the LUNKO team through our server. Only what you see before sending goes: the kind, your text, the screenshots, the phone model, the system and LUNKO versions, and the language. No chats, no wallet, no logs. The phone draws each screenshot anew, so the date and place it was taken do not go. Your @name goes only if you allow a reply.',
  infoTitle: 'What feedback sends',
  kindLabel: 'What is it?',
  kinds: { awkward: 'Awkward', broken: 'Not working', idea: 'Idea' },
  menu: 'Feedback',
  menuHint: 'A problem or an idea',
  previewTitle: 'Only this goes',
  promptAny: 'What happened?',
  prompts: { awkward: 'What is awkward?', broken: 'What is not working?', idea: 'What is the idea?' },
  removeShot: 'Remove the screenshot',
  reply: (handle) => `You may reply to @${handle}`,
  review: 'Review',
  send: 'Send',
  sent: 'Thank you!',
  sentBody: 'Your feedback is with the LUNKO team.',
  shotFailed: 'This screenshot could not be added. Try another one.',
  shots: 'Screenshots',
  shotsCount: (count, max) => `${count} of ${max}`,
  title: 'Feedback',
  unavailable: 'The feedback did not get through right now. Please try again in a minute.',
}

const UK: FeedbackCopy = {
  addShot: 'Додати',
  back: 'Назад',
  busy: 'На сьогодні відгуків досить. Надішли ще завтра.',
  done: 'Готово',
  failed: 'Відгук не надіслано. Перевір підключення до інтернету й спробуй ще раз.',
  info: 'Відгук іде команді LUNKO через наш сервер. Іде лише те, що ти бачиш перед відправкою: вид, твій текст, знімки, модель телефона, версії системи й LUNKO та мова. Ні чатів, ні гаманця, ні журналів. Кожен знімок телефон малює наново, тож дата й місце зйомки не йдуть. Твоє @ім’я йде, лише якщо дозволиш відповідь.',
  infoTitle: 'Що надсилає відгук',
  kindLabel: 'Що це?',
  kinds: { awkward: 'Незручно', broken: 'Не працює', idea: 'Ідея' },
  menu: 'Відгук',
  menuHint: 'Проблема чи ідея',
  previewTitle: 'Піде лише це',
  promptAny: 'Що сталося?',
  prompts: { awkward: 'Що незручно?', broken: 'Що не працює?', idea: 'Яка ідея?' },
  removeShot: 'Прибрати знімок',
  reply: (handle) => `Можна відповісти @${handle}`,
  review: 'Переглянути',
  send: 'Надіслати',
  sent: 'Дякуємо!',
  sentBody: 'Відгук уже в команди LUNKO.',
  shotFailed: 'Цей знімок не вдалося додати. Спробуй інший.',
  shots: 'Знімки екрана',
  shotsCount: (count, max) => `${count} з ${max}`,
  title: 'Відгук',
  unavailable: 'Зараз відгук не дійшов. Спробуй ще раз за хвилину.',
}

export const FEEDBACK_COPY: Record<SourceLanguage, FeedbackCopy> = { en: EN, uk: UK }
