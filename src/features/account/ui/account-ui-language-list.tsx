import { useStore } from '@nanostores/react'

import { languageName, languageOwnName, signInLanguages } from '@/features/chats/util/reader-language'
import { $firstScreenShown } from '@/features/core/data-access/first-screen'
import { ChoiceList } from '@/ui/choice-list'

// The languages a person reads in: sign-in asks for one, Menu changes it. Each in its own name, with the
// English name beside it.

export function AccountUiLanguageList({
  firstDrawn,
  onSelect,
  selected,
}: {
  /**
   * At a cold start, how many rows the first screen draws; the rest, below the fold and many in other
   * scripts, follow once that screen is on screen. Unset: every row at once.
   */
  firstDrawn?: number
  onSelect(code: string): void
  selected: string
}) {
  const firstScreenShown = useStore($firstScreenShown)
  const choices = signInLanguages().map((code) => {
    const title = languageOwnName(code)
    const english = languageName(code)
    return { detail: title === english ? undefined : english, key: code, title }
  })
  const drawn = firstDrawn === undefined || firstScreenShown ? choices : choices.slice(0, firstDrawn)
  return <ChoiceList choices={drawn} onSelect={onSelect} selected={selected} />
}
