import type { SourceLanguage } from '@/i18n/language'

// Words the kit itself says: closing a sheet, an empty value.

export interface KitCopy {
  close: string
  ok: string
  reveal: string
  hide: string
  hidden: string
}

export const KIT_COPY: Record<SourceLanguage, KitCopy> = {
  en: { close: 'Close', hidden: 'Hidden amount', hide: 'Hide', ok: 'OK', reveal: 'Show amount' },
  uk: { close: 'Закрити', hidden: 'Сума прихована', hide: 'Сховати', ok: 'Зрозуміло', reveal: 'Показати суму' },
}
