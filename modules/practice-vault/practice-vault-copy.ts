// Words of the practice vault, English and Ukrainian. The claims (the vault's promise, the post-quantum
// lines under (i) and "What is protected today") are the studio's approved wording, word for word.

export interface ProtectedLine {
  label: string
  text: string
}

export interface PracticeVaultCopy {
  title: string
  back: string
  entrySubtitle: string
  lead: string
  practiceOnly: string
  aboutKeyTitle: string
  aboutKey: string[]
  inVault: string
  steps: { create: string; request: string; wallet: string; key: string; wait: string; payout: string }
  done: string
  now: string
  later: string
  action: {
    create: string
    request: string
    confirmWallet: string
    confirmKey: string
    payout: string
    deposit: string
  }
  waitFor: (seconds: number) => string
  paidOut: string
  protectedTitle: string
  protectedLines: ProtectedLine[]
  review: {
    title: string
    what: string
    amount: string
    to: string
    fromWallet: string
    fromWalletNote: string
    walletShows: string
    networkFee: string
    network: string
    networkValue: string
    sign: string
    cancel: string
    noUndo: string
    toWallet: string
    toVault: string
    keyNote: string
  }
  whatIs: { create: string; request: string; wallet: string; key: string; payout: string; deposit: string }
  stage: { key: string; signing: string; confirming: string; phoneSigns: string }
  problem: {
    wallet: string
    notConfirmed: string
    notEnough: string
    generic: string
    network: string
    otherWallet: string
    noSigner: string
    tooEarly: string
  }
  /** The (i) beside the wallet's refusal. `Devnet` is the wallet's own menu item, and stands only here (C-132). */
  networkHint: { title: string; body: string }
}

const EN: PracticeVaultCopy = {
  title: 'Practice vault',
  back: 'Back',
  entrySubtitle: 'Practice money only: it has no real value',
  lead: 'Practice vault: two keys on your phone confirm a payout — a classical one and a post-quantum one. Without the post-quantum signature the payout does not go through',
  practiceOnly: 'Practice money only: it has no real value',
  aboutKeyTitle: 'The post-quantum key',
  aboutKey: [
    'The post-quantum signature is ML-DSA-44, the FIPS 204 standard. Your phone makes it, and a program on Solana verifies it',
    'No audit of the verifier program or of the signing library has been published, which is why this vault is for practice',
    'The second key, the fee payment and the Solana network itself use classical signatures. Squads can upgrade the vault program, and LUNKO can upgrade the verifier program',
  ],
  inVault: 'In the vault',
  steps: {
    create: 'Vault created',
    request: 'Payout requested',
    wallet: 'Confirmation 1 of 2: your wallet',
    key: 'Confirmation 2 of 2: this phone’s post-quantum key',
    wait: 'A 30-second wait',
    payout: 'Payout to your wallet',
  },
  done: 'Done',
  now: 'Now',
  later: 'Next',
  action: {
    create: 'Create the vault',
    request: 'Request a payout',
    confirmWallet: 'Confirm with the wallet',
    confirmKey: 'Confirm with this phone’s key',
    payout: 'Pay out',
    deposit: 'Put practice money in',
  },
  waitFor: (seconds) => `The payout opens in ${seconds} s`,
  paidOut: 'Paid out to your wallet',
  protectedTitle: 'What is protected today',
  protectedLines: [
    {
      label: 'Messages.',
      text: 'Messages are encrypted on your device using the open MLS standard. Post-quantum protection is not verified yet',
    },
    { label: 'Money.', text: 'Your wallet signs with a classical key. There is no post-quantum protection' },
    { label: 'Recovery.', text: 'There is no post-quantum path' },
    {
      label: 'The Solana network.',
      text: "Signatures are classical. Solana's registry of post-quantum keys has been announced; it is not live yet",
    },
    { label: 'Practice vault.', text: "One of the payout's two signatures is post-quantum. Practice money only" },
  ],
  review: {
    title: 'Check before you sign',
    what: 'What',
    amount: 'Amount',
    to: 'To',
    fromWallet: 'From your wallet',
    fromWalletNote: 'With the network fee and the space the vault takes on the network',
    walletShows: 'Your wallet shows it before you sign',
    networkFee: 'Network fee',
    network: 'Network',
    networkValue: 'Solana · Practice money',
    sign: 'Sign in the wallet',
    cancel: 'Not now',
    noUndo: "Once you approve, it can't be canceled.",
    toWallet: 'Your wallet',
    toVault: 'The vault',
    keyNote: 'This phone signs with its own key first, then your wallet pays the network fee',
  },
  whatIs: {
    create: 'A new vault, with practice money in it',
    request: 'A payout request; your wallet confirms it at once',
    wallet: 'Your wallet’s confirmation',
    key: 'The confirmation by this phone’s key',
    payout: 'The payout',
    deposit: 'Practice money into the vault',
  },
  stage: {
    key: 'Making this phone’s key…',
    signing: 'Approve in your wallet within a minute…',
    confirming: 'Sent. Waiting for the network to confirm…',
    phoneSigns: 'This phone signs with its key…',
  },
  problem: {
    wallet: "The wallet didn't sign. Try again",
    notConfirmed: "The network hasn't confirmed it yet. Check again in a minute",
    notEnough: 'Not enough practice money in your wallet. Add some in Money and try again',
    generic: 'Something went wrong. Try again',
    network: 'The vault works with practice money only. Turn on Practice money to use it',
    otherWallet: 'This vault belongs to another wallet. Connect the one you made it with',
    noSigner: 'This phone cannot make the key',
    tooEarly: 'A few more seconds. Try again',
  },
  networkHint: {
    title: 'Wallet on another network?',
    body: 'The vault works with practice money. If your wallet said the network doesn’t match, open Settings → Network → Devnet in the wallet and try again. When you’re done, switch the wallet back to its main network there.',
  },
}

const UK: PracticeVaultCopy = {
  title: 'Тренувальний сейф',
  back: 'Назад',
  entrySubtitle: 'Тут лише Тренувальні гроші: справжньої вартості вони не мають',
  lead: 'Тренувальний сейф: виплату підтверджують два ключі на твоєму телефоні — звичайний і постквантовий. Без постквантового підпису виплата не проходить',
  practiceOnly: 'Тут лише Тренувальні гроші: справжньої вартості вони не мають',
  aboutKeyTitle: 'Постквантовий ключ',
  aboutKey: [
    'Постквантовий підпис — ML-DSA-44 за стандартом FIPS 204. Його робить твій телефон, а перевіряє програма в Solana',
    'Аудиту програми-перевіряльника й бібліотеки підпису не опубліковано, тому сейф — тренувальний',
    'Другий ключ, оплата комісії й сама мережа Solana працюють на звичайних підписах. Програму сейфа може оновити Squads, програму-перевіряльник — LUNKO',
  ],
  inVault: 'У сейфі',
  steps: {
    create: 'Сейф створено',
    request: 'Запит на виплату',
    wallet: 'Підтвердження 1 з 2: твій гаманець',
    key: 'Підтвердження 2 з 2: постквантовий ключ цього телефона',
    wait: 'Затримка 30 секунд',
    payout: 'Виплата на твій гаманець',
  },
  done: 'Готово',
  now: 'Зараз',
  later: 'Далі',
  action: {
    create: 'Створити сейф',
    request: 'Запросити виплату',
    confirmWallet: 'Підтвердити гаманцем',
    confirmKey: 'Підтвердити ключем телефона',
    payout: 'Виплатити',
    deposit: 'Покласти Тренувальні гроші',
  },
  waitFor: (seconds) => `Виплата відкриється через ${seconds} с`,
  paidOut: 'Виплачено на твій гаманець',
  protectedTitle: 'Що захищено сьогодні',
  protectedLines: [
    {
      label: 'Листування.',
      text: 'Повідомлення шифруються на твоєму пристрої за відкритим стандартом MLS. Постквантового захисту ще не перевірено',
    },
    { label: 'Гроші.', text: 'Гаманець підписує звичайним ключем. Постквантового захисту немає' },
    { label: 'Відновлення.', text: 'Постквантового шляху немає' },
    {
      label: 'Мережа Solana.',
      text: 'Підписи звичайні. Реєстр постквантових ключів Solana оголошено; він ще не працює',
    },
    { label: 'Тренувальний сейф.', text: 'Один із двох підписів виплати — постквантовий. Лише на Тренувальних грошах' },
  ],
  review: {
    title: 'Перевір перед підписом',
    what: 'Що',
    amount: 'Сума',
    to: 'Куди',
    fromWallet: 'З гаманця',
    fromWalletNote: 'Разом із комісією мережі й місцем, яке сейф займає в мережі',
    walletShows: 'Гаманець покаже до підпису',
    networkFee: 'Комісія мережі',
    network: 'Мережа',
    networkValue: 'Solana · Тренувальні гроші',
    sign: 'Підписати в гаманці',
    cancel: 'Не зараз',
    noUndo: 'Скасувати після підпису не можна.',
    toWallet: 'Твій гаманець',
    toVault: 'Сейф',
    keyNote: 'Спершу телефон підписує своїм ключем, потім гаманець платить комісію мережі',
  },
  whatIs: {
    create: 'Новий сейф і Тренувальні гроші в ньому',
    request: 'Запит на виплату; гаманець одразу його підтверджує',
    wallet: 'Підтвердження гаманцем',
    key: 'Підтвердження ключем цього телефона',
    payout: 'Виплата',
    deposit: 'Тренувальні гроші в сейф',
  },
  stage: {
    key: 'Створюю ключ на цьому телефоні…',
    signing: 'Підтверди в гаманці протягом хвилини…',
    confirming: 'Надіслано. Чекаю підтвердження мережі…',
    phoneSigns: 'Телефон підписує своїм ключем…',
  },
  problem: {
    wallet: 'Гаманець не підписав. Спробуй ще раз',
    notConfirmed: 'Мережа ще не підтвердила. Перевір за хвилину',
    notEnough: 'Бракує Тренувальних грошей у гаманці. Додай їх у «Грошах» і спробуй ще',
    generic: 'Щось пішло не так. Спробуй ще раз',
    network: 'Сейф працює лише з Тренувальними грошима. Щоб скористатися ним, увімкни Тренувальні гроші',
    otherWallet: 'Цей сейф належить іншому гаманцю. Під’єднай той, яким його створено',
    noSigner: 'Цей телефон не може створити ключ',
    tooEarly: 'Ще кілька секунд. Спробуй ще раз',
  },
  networkHint: {
    title: 'Гаманець в іншій мережі?',
    body: 'Сейф працює з Тренувальними грошима. Якщо гаманець написав «Невідповідність мережі», відкрий у ньому Налаштування → Мережа → Devnet і спробуй ще раз. Коли закінчиш, поверни там основну мережу.',
  },
}

export const PRACTICE_VAULT_COPY = { en: EN, uk: UK }
