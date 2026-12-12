import { describe, expect, it, jest } from '@jest/globals'

import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import { SAVED_COPY } from '@/features/saved/saved-copy'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import { copyIn, UI_LANGUAGES, type UiLanguage } from '@/i18n/language'

jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))

const COUNTS = [1, 2, 5, 11, 21, 22, 25] as const
type Count = (typeof COUNTS)[number]

/** The word each count takes, written out by hand per language (not computed by the plural helper). */
function table(words: Record<Count, string>): Record<Count, string> {
  return words
}

const MEMBERS: Partial<Record<UiLanguage, Record<Count, string>>> = {
  en: table({ 1: 'member', 2: 'members', 5: 'members', 11: 'members', 21: 'members', 22: 'members', 25: 'members' }),
  lt: table({ 1: 'narys', 2: 'nariai', 5: 'nariai', 11: 'narių', 21: 'narys', 22: 'nariai', 25: 'nariai' }),
  lv: table({
    1: 'dalībnieks',
    2: 'dalībnieki',
    5: 'dalībnieki',
    11: 'dalībnieku',
    21: 'dalībnieks',
    22: 'dalībnieki',
    25: 'dalībnieki',
  }),
  pl: table({
    1: 'uczestnik',
    2: 'uczestnicy',
    5: 'uczestników',
    11: 'uczestników',
    21: 'uczestników',
    22: 'uczestnicy',
    25: 'uczestników',
  }),
  ru: table({
    1: 'участник',
    2: 'участника',
    5: 'участников',
    11: 'участников',
    21: 'участник',
    22: 'участника',
    25: 'участников',
  }),
  uk: table({
    1: 'учасник',
    2: 'учасники',
    5: 'учасників',
    11: 'учасників',
    21: 'учасник',
    22: 'учасники',
    25: 'учасників',
  }),
}

const SAVED_ITEMS: Partial<Record<UiLanguage, Record<Count, string>>> = {
  en: table({ 1: 'item', 2: 'items', 5: 'items', 11: 'items', 21: 'items', 22: 'items', 25: 'items' }),
  lt: table({ 1: 'įrašas', 2: 'įrašai', 5: 'įrašai', 11: 'įrašų', 21: 'įrašas', 22: 'įrašai', 25: 'įrašai' }),
  lv: table({ 1: 'vienums', 2: 'vienumi', 5: 'vienumi', 11: 'vienumu', 21: 'vienums', 22: 'vienumi', 25: 'vienumi' }),
  pl: table({ 1: 'pozycja', 2: 'pozycje', 5: 'pozycji', 11: 'pozycji', 21: 'pozycji', 22: 'pozycje', 25: 'pozycji' }),
  ru: table({ 1: 'запись', 2: 'записи', 5: 'записей', 11: 'записей', 21: 'запись', 22: 'записи', 25: 'записей' }),
  uk: table({ 1: 'запис', 2: 'записи', 5: 'записів', 11: 'записів', 21: 'запис', 22: 'записи', 25: 'записів' }),
}

const NEW_MESSAGES: Partial<Record<UiLanguage, Record<Count, string>>> = {
  en: table({ 1: 'new', 2: 'new', 5: 'new', 11: 'new', 21: 'new', 22: 'new', 25: 'new' }),
  lt: table({ 1: 'nauja', 2: 'naujos', 5: 'naujos', 11: 'naujų', 21: 'nauja', 22: 'naujos', 25: 'naujos' }),
  lv: table({ 1: 'jauna', 2: 'jaunas', 5: 'jaunas', 11: 'jaunu', 21: 'jauna', 22: 'jaunas', 25: 'jaunas' }),
  pl: table({ 1: 'nowa', 2: 'nowe', 5: 'nowych', 11: 'nowych', 21: 'nowych', 22: 'nowe', 25: 'nowych' }),
  ru: table({ 1: 'новое', 2: 'новых', 5: 'новых', 11: 'новых', 21: 'новое', 22: 'новых', 25: 'новых' }),
  uk: table({ 1: 'нове', 2: 'нові', 5: 'нових', 11: 'нових', 21: 'нове', 22: 'нові', 25: 'нових' }),
}

const SEEKER_OWNERS: Partial<Record<UiLanguage, Record<Count, string>>> = {
  en: table({
    1: 'Seeker owner',
    2: 'Seeker owners',
    5: 'Seeker owners',
    11: 'Seeker owners',
    21: 'Seeker owners',
    22: 'Seeker owners',
    25: 'Seeker owners',
  }),
  pl: table({
    1: 'właściciel',
    2: 'właściciele',
    5: 'właścicieli',
    11: 'właścicieli',
    21: 'właścicieli',
    22: 'właściciele',
    25: 'właścicieli',
  }),
  ru: table({
    1: 'владелец',
    2: 'владельца',
    5: 'владельцев',
    11: 'владельцев',
    21: 'владелец',
    22: 'владельца',
    25: 'владельцев',
  }),
  uk: table({
    1: 'власник',
    2: 'власники',
    5: 'власників',
    11: 'власників',
    21: 'власник',
    22: 'власники',
    25: 'власників',
  }),
}

function expectWordAfterCount(line: string, count: number, word: string) {
  // The count is followed by exactly this word (and not by a longer form that merely starts with it).
  expect(line).toMatch(new RegExp(`(^|\\s)${count} (\\S+ )?${word}(\\s|$|·)`, 'u'))
}

describe('counts read correctly in every language', () => {
  it.each(Object.entries(MEMBERS))('space members in %s', (language, words) => {
    const copy = copyIn(SPACES_COPY, language as UiLanguage)
    for (const count of COUNTS) expectWordAfterCount(copy.list.membersCount(count), count, words[count])
  })

  it.each(Object.entries(SAVED_ITEMS))('saved items in %s', (language, words) => {
    const copy = copyIn(SAVED_COPY, language as UiLanguage)
    for (const count of COUNTS) expectWordAfterCount(copy.pinnedCount(count), count, words[count])
  })

  it.each(Object.entries(NEW_MESSAGES))('new messages in %s', (language, words) => {
    const copy = copyIn(MY_LUNKO_COPY, language as UiLanguage)
    for (const count of COUNTS) expectWordAfterCount(copy.walletOnly.newMessages(count), count, words[count])
  })

  it.each(Object.entries(SEEKER_OWNERS))('Seeker owners listening in %s', (language, words) => {
    const copy = copyIn(SPACES_COPY, language as UiLanguage)
    for (const count of COUNTS) expect(copy.voiceRoom.listeningSeekerCount(count)).toContain(`${count} ${words[count]}`)
  })

  it('agrees the listening verb with the count in Ukrainian and Polish', () => {
    const uk = copyIn(SPACES_COPY, 'uk')
    expect(uk.list.listenersCount(1)).toBe('1 слухає')
    expect(uk.list.listenersCount(21)).toBe('21 слухає')
    expect(uk.list.listenersCount(5)).toBe('5 слухають')
    const pl = copyIn(SPACES_COPY, 'pl')
    expect(pl.list.listenersCount(2)).toBe('2 słuchają')
    expect(pl.list.listenersCount(5)).toBe('5 słucha')
  })

  it('says "hidden" in the singular for one item in Spanish, French and Portuguese', () => {
    expect(copyIn(MY_LUNKO_COPY, 'es').rearrange.hiddenCount(1)).toBe('1 oculto')
    expect(copyIn(MY_LUNKO_COPY, 'es').rearrange.hiddenCount(2)).toBe('2 ocultos')
    expect(copyIn(MY_LUNKO_COPY, 'fr').rearrange.hiddenCount(1)).toBe('1 masqué')
    expect(copyIn(MY_LUNKO_COPY, 'pt').rearrange.hiddenCount(5)).toBe('5 ocultos')
  })

  it('reads 1 differently from 5 wherever the language has plural forms', () => {
    for (const language of UI_LANGUAGES) {
      if (['id', 'vi', 'tr'].includes(language)) continue
      const spaces = copyIn(SPACES_COPY, language)
      const saved = copyIn(SAVED_COPY, language)
      expect(spaces.list.membersCount(1).replace('1', '#')).not.toBe(spaces.list.membersCount(5).replace('5', '#'))
      expect(saved.pinnedCount(1).replace('1', '#')).not.toBe(saved.pinnedCount(5).replace('5', '#'))
    }
  })
})
