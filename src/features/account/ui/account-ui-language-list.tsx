import { languageName, languageOwnName, signInLanguages } from '@/features/chats/util/reader-language'
import { ChoiceList } from '@/ui/choice-list'

// The languages a person reads in (P-02, G-12): sign-in asks for one, Menu changes it. Each in its own name, with the
// English name beside it.

export function AccountUiLanguageList({ onSelect, selected }: { onSelect(code: string): void; selected: string }) {
  const choices = signInLanguages().map((code) => {
    const title = languageOwnName(code)
    const english = languageName(code)
    return { detail: title === english ? undefined : english, key: code, title }
  })
  return <ChoiceList choices={choices} onSelect={onSelect} selected={selected} />
}
