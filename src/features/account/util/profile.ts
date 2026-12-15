import { HANDLE_PATTERN } from '@/features/account/util/handle'
import { cleanName } from '@/features/chats/util/display-name'
import { isReaderLanguage } from '@/features/chats/util/reader-language'

/** The account on this phone: the registered handle, the display name and the reading language. */
export interface AccountProfile {
  handle: string
  displayName: string
  language: string
}

/**
 * A display name as saved: the rule a chat shows names by (no control, invisible or direction marks, single spaces,
 * at most 40 characters), never empty.
 */
export function cleanDisplayName(value: string, handle: string): string {
  const cleaned = cleanName(value)
  return cleaned.length > 0 ? cleaned : handle
}

/** A saved profile, or null when it is missing or damaged: then sign-in starts again. */
export function parseProfile(value: string | null): AccountProfile | null {
  if (!value) return null
  try {
    const saved = JSON.parse(value) as Partial<AccountProfile>
    if (typeof saved.handle !== 'string' || !HANDLE_PATTERN.test(saved.handle)) return null
    if (typeof saved.language !== 'string' || !isReaderLanguage(saved.language)) return null
    const displayName = typeof saved.displayName === 'string' ? saved.displayName : ''
    return { displayName: cleanDisplayName(displayName, saved.handle), handle: saved.handle, language: saved.language }
  } catch {
    return null
  }
}
