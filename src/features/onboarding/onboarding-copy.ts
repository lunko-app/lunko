import type { HandleReason } from '@/features/account/data-access/edge-account'
import type { HandleProblem } from '@/features/account/util/handle'
import { CATALOGS } from '@/i18n/catalogs'
import { type SourceLanguage, toUiLanguage } from '@/i18n/languages'

// Sign-in speaks the language the person picks on its first screen.
// Terms follow the product glossary; the privacy line is fixed wording, kept word for word.

export interface OnboardingCopy {
  greeting: string
  tagline: string
  languageTitle: string
  languageHint: string
  next: string
  back: string
  handleTitle: string
  handleHint: string
  handleLabel: string
  /** An example handle in the empty field: Latin letters, as every handle, and a name familiar in this language. */
  handlePlaceholder: string
  checking: string
  free: (handle: string) => string
  /** Why a handle is not free, in plain words: never Edge's code. */
  unavailable: Record<HandleReason, string>
  freeVariants: string
  problems: Record<HandleProblem, string>
  /** A rule Edge names that this version of the app does not know yet. */
  invalid: string
  /** Edge asks to try again later: it cannot check names right now. */
  later: string
  offline: string
  failed: string
  /** Part of a wipe of this phone did not go through: one plain line and a button to run it again. */
  leftoverWipe: string
  wipeAgain: string
  displayNameTitle: string
  displayNameHint: string
  privacy: string
  continue: string
  creatingKeys: string
  claimSkr: string
  claimingSkr: string
  skrNotOwner: (handle: string) => string
  skrCancelled: string
  skrNoWallet: string
  legalLead: string
  termsLink: string
  legalAnd: string
  privacyLink: string
}

const EN: OnboardingCopy = {
  back: 'Back',
  checking: 'Checking…',
  claimSkr: 'Confirm .skr in wallet',
  claimingSkr: 'Checking wallet…',
  continue: 'Continue',
  creatingKeys: 'Creating keys…',
  displayNameHint: 'Any language: the way friends will see you.',
  displayNameTitle: 'Display name',
  failed: 'Something went wrong. Try again.',
  free: (handle) => `@${handle} is free`,
  freeVariants: 'Free:',
  greeting: 'Hi! I’m Lunko.',
  handleHint: 'Latin a–z, digits and _, 4–20 characters',
  handleLabel: 'Handle',
  handlePlaceholder: 'alex_m',
  handleTitle: 'Choose your handle',
  invalid: 'This handle can’t be used',
  languageHint: 'Messages in other languages are translated into it.',
  languageTitle: 'Your language',
  later: 'Can’t check handles right now. Try again in a minute.',
  leftoverWipe: 'Some of LUNKO’s data is still on this phone.',
  legalAnd: 'and',
  legalLead: 'By continuing, you agree to our',
  next: 'Next',
  offline: 'You need the internet to reserve a handle.',
  privacy: 'Private: no phone number, under a pseudonym',
  privacyLink: 'Privacy Policy',
  problems: {
    characters: 'Only a–z, digits and _, 4–20',
    double_underscore: 'Only one _ in a row',
    empty: 'Type the handle you want',
    end: 'Don’t end with _',
    start: 'Start with a letter',
    too_long: 'At most 20 characters',
    too_short: 'At least 4 characters',
  },
  skrCancelled: 'Wallet closed before confirming. Try again when ready.',
  skrNoWallet: 'No Solana wallet found on this phone. Install a wallet or pick a free handle.',
  skrNotOwner: (handle) => `This wallet doesn’t own ${handle}.skr. Switch wallets or pick a free handle.`,
  tagline: 'Private chat. One-tap stocks.',
  termsLink: 'Terms of Use',
  unavailable: {
    held_for_skr: 'Held for the owner of the same .skr name',
    look_alike: 'Too close to a taken handle',
    reserved: 'This handle is reserved',
    taken: 'This handle is taken',
  },
  wipeAgain: 'Wipe again',
}

const UK: OnboardingCopy = {
  back: 'Назад',
  checking: 'Перевіряю…',
  claimSkr: 'Підтвердити .skr у гаманці',
  claimingSkr: 'Перевіряю в гаманці…',
  continue: 'Продовжити',
  creatingKeys: 'Створюю ключі…',
  displayNameHint: 'Будь-якою мовою — так тебе бачитимуть друзі.',
  displayNameTitle: 'Показуване ім’я',
  failed: 'Щось пішло не так. Спробуй ще раз.',
  free: (handle) => `@${handle} вільне`,
  freeVariants: 'Вільні:',
  greeting: 'Привіт! Я Lunko.',
  handleHint: 'Латиниця a–z, цифри, _, 4–20 символів',
  handleLabel: '@ім’я',
  handlePlaceholder: 'olena_k',
  handleTitle: 'Обери @ім’я',
  invalid: 'Таке ім’я не підходить',
  languageHint: 'Повідомлення іншими мовами перекладаємо цією мовою.',
  languageTitle: 'Твоя мова',
  later: 'Зараз не можу перевірити ім’я. Спробуй за хвилину.',
  leftoverWipe: 'Частина даних LUNKO ще лишилась на цьому телефоні.',
  legalAnd: 'та',
  legalLead: 'Продовжуючи, ти приймаєш',
  next: 'Далі',
  offline: 'Потрібен інтернет, щоб зарезервувати ім’я.',
  privacy: 'Приватно: без номера телефону, під псевдонімом',
  privacyLink: 'Політику приватності',
  problems: {
    characters: 'Лише a–z, цифри, _, 4–20',
    double_underscore: 'Не більше одного _ поспіль',
    empty: 'Введи @ім’я, яке хочеш',
    end: 'Без _ у кінці',
    start: 'Почни з літери',
    too_long: 'Щонайбільше 20 символів',
    too_short: 'Щонайменше 4 символи',
  },
  skrCancelled: 'Гаманець закрито до підтвердження. Спробуй ще раз.',
  skrNoWallet: 'На телефоні не знайдено гаманця Solana. Встанови гаманець або обери вільне @ім’я.',
  skrNotOwner: (handle) => `Цей гаманець не володіє ${handle}.skr. Зміни гаманець або обери вільне @ім’я.`,
  tagline: 'Приватний чат. Акції в один дотик.',
  termsLink: 'Умови користування',
  unavailable: {
    held_for_skr: 'Тримаємо для власника такого ж .skr-імені',
    look_alike: 'Надто схоже на зайняте ім’я',
    reserved: 'Це ім’я зарезервоване',
    taken: 'Ім’я зайняте',
  },
  wipeAgain: 'Стерти ще раз',
}

export const ONBOARDING_COPY: Record<SourceLanguage, OnboardingCopy> = { en: EN, uk: UK }

/** Sign-in speaks the language picked on its first screen, when the app speaks it; English otherwise. */
export function onboardingCopy(language: string): OnboardingCopy {
  const ui = toUiLanguage(language)
  return ui === 'en' || ui === 'uk' ? ONBOARDING_COPY[ui] : CATALOGS[ui].onboarding
}
