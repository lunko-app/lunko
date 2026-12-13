import type { SourceLanguage } from '@/i18n/languages'

// The computer's own lines: the Market's right pane before an asset is chosen, the window that could
// not open its local store, and the lines of Saved that name the phone on a phone. Terms follow the
// product glossary; the other interface languages live in src/i18n/catalogs.

export type DesktopCopy = {
  /** The Market's right pane in a wide window, before an asset is chosen in the list. */
  pickAsset: string
  /** The window could not open its local store: nothing is shown or written. */
  failedTitle: string
  failedBody: string
  /** Saved on the computer: the phone's lines without the phone. */
  saved: {
    emptyBody: string
    failed: string
    privateNotePlaceholder: string
  }
}

export const DESKTOP_COPY: Record<SourceLanguage, DesktopCopy> = {
  en: {
    failedBody: 'Restart LUNKO and try again.',
    failedTitle: 'LUNKO did not open',
    pickAsset: 'Choose an asset from the list',
    saved: {
      emptyBody: 'Keep notes, links, and asset cards here — even offline.',
      failed: 'Saved did not open. Restart LUNKO and try again.',
      privateNotePlaceholder: 'Why you saved this asset…',
    },
  },
  uk: {
    failedBody: 'Перезапусти LUNKO й спробуй ще раз.',
    failedTitle: 'LUNKO не відкрився',
    pickAsset: 'Обери актив у списку',
    saved: {
      emptyBody: 'Тримай тут нотатки, посилання й картки активів — навіть без мережі.',
      failed: 'Збережене не відкрилося. Перезапусти LUNKO й спробуй ще раз.',
      privateNotePlaceholder: 'Чому ти зберіг цей актив…',
    },
  },
}
