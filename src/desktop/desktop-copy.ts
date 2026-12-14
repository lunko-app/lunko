import type { SourceLanguage } from '@/i18n/languages'

// The computer's own lines: the Market's right pane before an asset is chosen, the window that could
// not open its local store (or finds it sealed after a Windows password reset), and the lines of Saved
// that name the phone on a phone. Terms follow the product glossary; the other interface languages
// live in src/i18n/catalogs.

export type DesktopCopy = {
  /** The Market's right pane in a wide window, before an asset is chosen in the list. */
  pickAsset: string
  /** The window could not open its local store: nothing is shown or written. */
  failedTitle: string
  failedBody: string
  tryAgain: string
  /** The store is there, but Windows no longer opens it for this account (a Windows password reset). */
  sealed: {
    title: string
    body: string
    startOver: string
    confirmTitle: string
    confirmBody: string
    confirm: string
    cancel: string
    startOverFailed: string
  }
  /** Saved on the computer: the phone's lines without the phone. */
  saved: {
    emptyBody: string
    failed: string
    privateNotePlaceholder: string
  }
}

export const DESKTOP_COPY: Record<SourceLanguage, DesktopCopy> = {
  en: {
    failedBody: 'Its data on this computer did not open. Nothing was changed.',
    failedTitle: 'LUNKO did not open',
    pickAsset: 'Choose an asset from the list',
    saved: {
      emptyBody: 'Keep notes, links, and asset cards here — even offline.',
      failed: 'Saved did not open. Restart LUNKO and try again.',
      privateNotePlaceholder: 'Why you saved this asset…',
    },
    sealed: {
      body: 'Windows locks it to your account. After a Windows password reset, that lock no longer opens.',
      cancel: 'Cancel',
      confirm: 'Start over',
      confirmBody:
        'LUNKO forgets what it kept on this computer: Saved and your settings. Nothing changes on your phone.',
      confirmTitle: 'Start over?',
      startOver: 'Start over on this computer',
      startOverFailed: 'Could not start over. Try again.',
      title: 'LUNKO can’t open its data here',
    },
    tryAgain: 'Try again',
  },
  uk: {
    failedBody: 'Дані на цьому комп’ютері не відкрилися. Нічого не змінено.',
    failedTitle: 'LUNKO не відкрився',
    pickAsset: 'Обери актив у списку',
    saved: {
      emptyBody: 'Тримай тут нотатки, посилання й картки активів — навіть без мережі.',
      failed: 'Збережене не відкрилося. Перезапусти LUNKO й спробуй ще раз.',
      privateNotePlaceholder: 'Чому ти зберіг цей актив…',
    },
    sealed: {
      body: 'Windows замикає їх під твоїм обліковим записом. Після скидання пароля Windows цей замок уже не відкрити.',
      cancel: 'Скасувати',
      confirm: 'Почати наново',
      confirmBody:
        'LUNKO забуде все, що тримав на цьому комп’ютері: «Збережене» й налаштування. Телефону це не стосується.',
      confirmTitle: 'Почати наново?',
      startOver: 'Почати наново на цьому комп’ютері',
      startOverFailed: 'Не вдалося почати наново. Спробуй ще раз.',
      title: 'LUNKO не може відкрити свої дані',
    },
    tryAgain: 'Спробувати ще раз',
  },
}
