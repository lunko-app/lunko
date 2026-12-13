import type { SourceLanguage } from '@/i18n/language'

// Words the kit itself says: closing a sheet, an empty value, an amount it could not read.

export interface KitCopy {
  /** A pasted or written amount that reads two ways, or not at all: the person types it in. */
  amountUnclear: string
  close: string
  ok: string
  reveal: string
  hide: string
  hidden: string
}

export const KIT_COPY: Record<SourceLanguage, KitCopy> = {
  en: {
    amountUnclear: 'Couldn’t read this amount. Type it in.',
    close: 'Close',
    hidden: 'Hidden amount',
    hide: 'Hide',
    ok: 'OK',
    reveal: 'Show amount',
  },
  uk: {
    amountUnclear: 'Не вдалося прочитати суму. Введи її вручну.',
    close: 'Закрити',
    hidden: 'Сума прихована',
    hide: 'Сховати',
    ok: 'Зрозуміло',
    reveal: 'Показати суму',
  },
}
