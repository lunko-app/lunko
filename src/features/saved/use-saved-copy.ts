import { SAVED_COPY, type SavedCopy } from '@/features/saved/saved-copy'
import { useCopy } from '@/i18n/language'

/** Saved's lines in the app's language. The computer's twin (./use-saved-copy.web.ts) never says "phone". */
export function useSavedCopy(): SavedCopy {
  return useCopy(SAVED_COPY)
}
