import { useMemo } from 'react'

import { DESKTOP_COPY } from '@/desktop/desktop-copy'
import { SAVED_COPY, type SavedCopy } from '@/features/saved/saved-copy'
import { useCopy } from '@/i18n/language'

/**
 * Saved's lines on the computer: the lines that name the phone come from the computer's own
 * dictionary, everything else is the phone's. Saved on a computer makes no claim about encryption
 * that has not been checked on a computer.
 */
export function useSavedCopy(): SavedCopy {
  const copy = useCopy(SAVED_COPY)
  const here = useCopy(DESKTOP_COPY).saved
  return useMemo(
    () => ({
      ...copy,
      editor: { ...copy.editor, privateNotePlaceholder: here.privateNotePlaceholder },
      empty: { ...copy.empty, body: here.emptyBody },
      failed: here.failed,
    }),
    [copy, here],
  )
}
