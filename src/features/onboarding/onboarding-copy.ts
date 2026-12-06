import type { HandleProblem } from '@/features/account/util/handle'

// Sign-in speaks the language the person picks on its first screen: Ukrainian, otherwise English.
// Terms follow the product glossary; the privacy line is an approved claim, word for word.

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
  checking: string
  free: (handle: string) => string
  taken: string
  reserved: string
  freeVariants: string
  problems: Record<HandleProblem, string>
  offline: string
  failed: string
  displayNameTitle: string
  displayNameHint: string
  privacy: string
  continue: string
  creatingKeys: string
}

const EN: OnboardingCopy = {
  back: 'Back',
  checking: 'Checking…',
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
  handleTitle: 'Choose your handle',
  languageHint: 'Messages in other languages are translated into it.',
  languageTitle: 'Your language',
  next: 'Next',
  offline: 'You need the internet to reserve a handle.',
  privacy: 'Private: no phone number, under a pseudonym',
  problems: {
    characters: 'Only a–z, digits and _, 4–20',
    empty: 'Type the handle you want',
    too_long: 'At most 20 characters',
    too_short: 'At least 4 characters',
  },
  reserved: 'This handle is reserved',
  tagline: 'Life in your colors.',
  taken: 'This handle is taken',
}

const UK: OnboardingCopy = {
  back: 'Назад',
  checking: 'Перевіряю…',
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
  handleTitle: 'Обери @ім’я',
  languageHint: 'Повідомлення іншими мовами перекладаємо цією мовою.',
  languageTitle: 'Твоя мова',
  next: 'Далі',
  offline: 'Потрібен інтернет, щоб зарезервувати ім’я.',
  privacy: 'Приватно: без номера телефону, під псевдонімом',
  problems: {
    characters: 'Лише a–z, цифри, _, 4–20',
    empty: 'Введи @ім’я, яке хочеш',
    too_long: 'Щонайбільше 20 символів',
    too_short: 'Щонайменше 4 символи',
  },
  reserved: 'Це ім’я зарезервоване',
  tagline: 'Life in your colors.',
  taken: 'Ім’я зайняте',
}

export function onboardingCopy(language: string): OnboardingCopy {
  return language === 'uk' ? UK : EN
}
