import { useLayoutEffect, useState } from 'react'

import { amountEditor } from '@/features/swap/util/swap-amount'
import type { UiLanguage } from '@/i18n/language'

/**
 * The `onChangeText` of an amount field that shows `value`. Each change reads against the text the
 * field last took (`amountEditor`), so keys typed faster than the screen draws stay typing, and goes to
 * `onEdit` with whether a paste was refused.
 */
export function useAmountEdit(
  value: string,
  decimals: number,
  lang: UiLanguage,
  onEdit: (text: string, refused: boolean) => void,
): (next: string) => void {
  const [editor] = useState(() => amountEditor(value))
  useLayoutEffect(() => {
    editor.sync(value)
  }, [editor, value])
  return (next) => {
    const edit = editor.edit(next, decimals, lang)
    onEdit(edit.text, edit.refused)
  }
}
