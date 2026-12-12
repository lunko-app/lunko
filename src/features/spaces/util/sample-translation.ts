// Ready translations of the sample posts and comments of the community preview. The samples are
// written in English or Ukrainian; a reader in any other language reads the English line, so no
// sample ever shows up blank or in a language the reader did not choose.

type SampleLines = Readonly<{ en: string } & Partial<Record<string, string>>>

const SAMPLE_TRANSLATIONS: Readonly<Record<string, SampleLines>> = Object.freeze({
  'comment-sr-1': {
    en: 'Thanks for the clear breakdown of the SKR/USDC pool depth!',
    uk: 'Дякую за чіткий розбір глибини пулу SKR/USDC!',
  },
  'comment-sr-2': {
    en: 'The note on NVDAx is very timely before a swap.',
    uk: 'Примітка щодо NVDAx дуже доречна перед свопом.',
  },
  'entry-lb-1': {
    en: 'Anyone checked SKR pool depth today? Volume is holding steady.',
    uk: 'Хто дивився ліквідність SKR сьогодні? Обсяг тримається рівно.',
  },
  'entry-lb-2': {
    en: 'Thanks in the chat for the SKR liquidity breakdown.',
    uk: 'Подяка в чаті за розбір ліквідності SKR.',
  },
  'entry-od-1': {
    en: 'In LUNKO v1.1, closed Seeker chats, paid channels via Solana Pay and voice rooms live in one Chats list.',
    uk: 'У LUNKO v1.1 закриті чати Seeker, платні канали через Solana Pay та голосові кімнати живуть в одному списку «Чати».',
  },
  'entry-sb-1': {
    en: 'Anyone checked SKR pool depth today? Volume is holding steady.',
    uk: 'Хто дивився ліквідність SKR сьогодні? Обсяг тримається рівно.',
  },
  'entry-sb-2': {
    en: 'Thanks in the chat for the SKR liquidity breakdown.',
    uk: 'Подяка в чаті за розбір ліквідності SKR.',
  },
  'entry-sr-1': {
    en: 'SKR and NVDAx liquidity review: the SKR/USDC pool holds its depth without sharp drops.',
    uk: 'Огляд ліквідності SKR та NVDAx: пул SKR/USDC утримує глибину без різких зливів.',
  },
})

/**
 * The line a reader sees in place of a sample's original, or null when the original is already in
 * the reader's language (or is the English fallback itself). Only samples have ready translations.
 */
export function sampleTranslation(id: string, sourceLanguage: string, readerLanguage: string): string | null {
  const lines = SAMPLE_TRANSLATIONS[id]
  if (!lines || sourceLanguage === readerLanguage) return null
  const own = lines[readerLanguage]
  if (own) return own
  return sourceLanguage === 'en' ? null : lines.en
}

/** Whether a sample has a ready English line, which every language falls back to. */
export function hasSampleTranslation(id: string): boolean {
  return Boolean(SAMPLE_TRANSLATIONS[id]?.en)
}
