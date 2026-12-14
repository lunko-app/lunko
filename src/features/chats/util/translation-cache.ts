// Translations made on this phone while the app runs, kept in memory only: a message is private text, so its
// translation is never written to disk and is gone when the app closes. A message shown again (scrolling back,
// reopening the chat) comes from here and does not run the translator again.

export type Remembered = { ms: number; source: string; text: string }

/** About a screenful of chats; the entry used longest ago goes first. */
export const TRANSLATIONS_KEPT = 200

const kept = new Map<string, Remembered>()

const key = (text: string, reader: string) => `${reader}\u0000${text}`

/** The translation of this text into the reader's language made earlier in this run of the app. */
export function rememberedTranslation(text: string, reader: string): Remembered | undefined {
  const at = key(text, reader)
  const found = kept.get(at)
  if (found) {
    // Used again: it becomes the newest entry.
    kept.delete(at)
    kept.set(at, found)
  }
  return found
}

/** A wipe of the phone: the translations made in this run go too. */
export function forgetTranslationsInMemory(): void {
  kept.clear()
}

export function rememberTranslation(text: string, reader: string, translation: Remembered): void {
  const at = key(text, reader)
  kept.delete(at)
  kept.set(at, translation)
  while (kept.size > TRANSLATIONS_KEPT) {
    const oldest = kept.keys().next()
    if (oldest.done) break
    kept.delete(oldest.value)
  }
}

/** Translates a text once per run of the app: the second time it comes from memory. */
export async function translateOnce(
  text: string,
  reader: string,
  translate: () => Promise<Remembered>,
): Promise<Remembered> {
  const found = rememberedTranslation(text, reader)
  if (found) return found
  const done = await translate()
  rememberTranslation(text, reader, done)
  return done
}

/** Empties the memory: a cleared chat and a deleted account leave no translation behind, even in memory. */
export function forgetTranslations(): void {
  kept.clear()
}
