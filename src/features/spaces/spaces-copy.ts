import { plural } from '@/i18n/plural'

// Copy for community spaces, screen protection ("Nothing leaves"), and paid channels via Solana Pay.
// Counts take the language's own plural forms.

export interface SpacesCopy {
  list: {
    newSpace: string
    /** One small word on everything the community preview made up: spaces, people, counts, posts. */
    sample: string
    seekerBadge: string
    liveNow: (count: number) => string
    voiceRoomLine: (speaker: string) => string
    encryptedShort: string
    membersCount: (count: number) => string
    listenersCount: (count: number) => string
  }
  kinds: {
    group: string
    closedChat: string
    channel: string
    closedChannel: string
    publicChannel: string
    room: string
    closedRoom: string
    openRoom: string
  }
  nothingLeaves: {
    title: string
    shortOn: string
    shortOff: string
    /** Honest OS-specific explanation under (i) — never claims screenshots are impossible. */
    androidBody: string
    otherOsBody: string
    copyDisabledNotice: string
    unavailableForPublic: string
  }
  seekerGate: {
    headerTitle: string
    entryBadge: string
    requiredTitle: string
    requiredSgtOrSkr: string
    requiredSgtOnly: string
    privacyTitle: string
    privacyBody: string
    privacyInfoTitle: string
    privacyInfoBody: string
    signatureOnlyNote: string
    confirmInWallet: string
    noSeekerInWallet: string
    verifiedReady: string
    enterSpace: string
  }
  groupChat: {
    today: string
    translated: string
    showOriginal: string
    showTranslation: string
    tipReceiptTitle: string
    confirmedAt: (clock: string) => string
    checkTokenPrompt: (symbol: string) => string
    openCard: string
    messagePlaceholder: string
    send: string
  }
  paidChannel: {
    creatorLine: (creator: string) => string
    chooseAsset30d: string
    chooseAssetOneTime: string
    trustEncrypted: string
    trustDirectPayout: string
    trustInstantAccess: string
    reviewPayment: string
    reviewTitle: string
    reviewPill: string
    signTokenNote: string
    recipientLabel: string
    recipientAddressLabel: (name: string) => string
    unlocksLabel: string
    unlocksUntilValue: (title: string, dayMonth: string) => string
    unlocksForeverValue: (title: string) => string
    networkFeeLabel: string
    feeEstimateDefault: string
    honestyUnlocks30d: string
    honestyUnlocksOneTime: string
    honestyPublicChain: string
    honestyNoUndo: string
    honestyOfflineAdmission: string
    signInWallet: string
    connectWalletFirst: string
    paidUntilBadge: (dayMonth: string) => string
    paidActiveBadge: string
    commentsCount: (count: number) => string
    commentsTitle: string
    commentPlaceholder: string
    postComment: string
    noCommentsYet: string
    /** A channel whose data names no payee: nothing can be paid. */
    noPayee: string
    renewBanner: (dayMonth: string, price: string) => string
    renewButton: string
    expiredTitle: (dayMonth: string) => string
    expiredBody: string
    authorPostPlaceholder: string
    publishPost: string
    creatorPreviewLabel: string
    creatorPreviewActive: string
    creatorPreviewExpired: string
    /** Verbatim disclosure for tokenized stocks (e.g. NVDAx). */
    tokenizedStockClaim: string
  }
  disclosures: {
    /** Verbatim open channel disclosure. */
    openChannelPublic: string
    /** Verbatim open room disclosure. */
    openRoomPublic: string
    recordingOff: string
    acknowledgeAndJoinRoom: string
  }
  voiceRoom: {
    speakersCount: (count: number) => string
    listeningCount: (count: number) => string
    listeningSeekerCount: (count: number) => string
    roleHost: string
    roleSpeaker: string
    roleListener: string
    seekerOnlyPill: string
    captionsOnDevice: (languageName: string) => string
    sampleCaption: string
    aiVoiceLabel: string
    aiVoiceActive: string
    aiVoiceConsentTitle: string
    aiVoiceConsentBody: string
    aiVoiceConsentApprove: string
    aiVoiceTurnOff: string
    /** Canonical button label («Попросити слово» / «Ask to speak»). */
    askToSpeak: string
    handRaised: string
    muteMic: string
    unmuteMic: string
    leaveRoom: string
    listenerMutedHint: string
  }
  newSpace: {
    title: string
    kindGroup: string
    kindChannel: string
    kindRoom: string
    nameLabel: (kindLabel: string) => string
    namePlaceholderGroup: string
    namePlaceholderChannel: string
    namePlaceholderRoom: string
    descriptionLabel: string
    descriptionPlaceholder: string
    whoCanJoin: string
    ruleInviteTitle: string
    ruleInviteSubtitle: string
    ruleSeekerTitle: string
    ruleSeekerSubtitle: string
    rulePaidTitle: string
    rulePaidSubtitle: string
    rulePublicChannelTitle: string
    rulePublicChannelSubtitle: string
    ruleOpenRoomTitle: string
    ruleOpenRoomSubtitle: string
    price30dLabel: string
    screenProtectionLabel: string
    enabled: string
    disabled: string
    createGroup: string
    createChannel: string
    createRoom: string
    nameRequired: string
    /** Under "Paid entry" when the creator has no linked wallet to be paid into. */
    paidNeedsWallet: string
  }
}

export const SPACES_COPY: Record<'en' | 'uk', SpacesCopy> = {
  en: {
    disclosures: {
      acknowledgeAndJoinRoom: 'Join open room',
      openChannelPublic: 'An open channel is public: anyone with the link can read it',
      openRoomPublic: 'An open room is public: anyone with the link can listen',
      recordingOff: 'Recording off',
    },
    groupChat: {
      checkTokenPrompt: (symbol) => `Lunko, check ${symbol}`,
      confirmedAt: (clock) => `Confirmed · ${clock}`,
      messagePlaceholder: 'Message',
      openCard: 'Open card',
      send: 'Send',
      showOriginal: 'Original',
      showTranslation: 'Translate',
      tipReceiptTitle: 'Receipt · In-chat tip',
      today: 'Today',
      translated: 'Translated',
    },
    kinds: {
      channel: 'Channel',
      closedChannel: 'Closed channel',
      closedChat: 'Invite-only chat',
      closedRoom: 'Voice room',
      group: 'Group',
      openRoom: 'Open room',
      publicChannel: 'Public channel',
      room: 'Room',
    },
    list: {
      encryptedShort: 'Encrypted',
      listenersCount: (count) => `${count} listening`,
      liveNow: (count) => `${count} live`,
      membersCount: (count) => `${count} ${plural('en', count, { one: 'member', other: 'members' })}`,
      newSpace: 'New space',
      sample: 'Sample',
      seekerBadge: 'Seeker',
      voiceRoomLine: (speaker) => `Voice room · ${speaker} is speaking`,
    },
    newSpace: {
      createChannel: 'Create channel',
      createGroup: 'Create invite-only chat',
      createRoom: 'Create room',
      descriptionLabel: 'Description',
      descriptionPlaceholder: 'What members or readers will find here',
      disabled: 'Off',
      enabled: 'Enabled',
      kindChannel: 'Channel',
      kindGroup: 'Group',
      kindRoom: 'Room',
      nameLabel: (kindLabel) => `${kindLabel} name`,
      namePlaceholderChannel: 'Seeker Macro Notes',
      namePlaceholderGroup: 'Seeker Builders',
      namePlaceholderRoom: 'Seeker Weekly Sync',
      nameRequired: 'Enter a name for this space.',
      paidNeedsWallet: 'Link your own wallet first: paid entry goes straight to it.',
      price30dLabel: '30-day price',
      ruleInviteSubtitle: 'Only people you invite can join',
      ruleInviteTitle: 'Invite only',
      ruleOpenRoomSubtitle: 'Anyone with the link can listen',
      ruleOpenRoomTitle: 'Open room',
      rulePaidSubtitle: 'Paid straight to your wallet',
      rulePaidTitle: 'Paid entry (Solana Pay)',
      rulePublicChannelSubtitle: 'Anyone with the link can read it',
      rulePublicChannelTitle: 'Public channel',
      ruleSeekerSubtitle: 'Genesis Token or .skr name',
      ruleSeekerTitle: 'Seeker owners only',
      screenProtectionLabel: 'Nothing leaves (screen protection)',
      title: 'New space',
      whoCanJoin: 'Who can join',
    },
    nothingLeaves: {
      androidBody:
        'Copying, forwarding and exporting messages in this space are turned off. On Android, system screen capture receives a blank frame; another camera pointed at the screen can never be stopped.',
      copyDisabledNotice: 'Copying and forwarding are turned off in this space.',
      otherOsBody:
        'Copying, forwarding and exporting messages in this space are turned off. On iPhone and web, the system does not turn off screenshots, and another camera pointed at the screen can never be stopped.',
      shortOff: 'Off',
      shortOn: 'Nothing leaves',
      title: 'Nothing leaves',
      unavailableForPublic: 'Open rooms and public channels can be read or heard by anyone with the link.',
    },
    paidChannel: {
      authorPostPlaceholder: 'Write an encrypted post for subscribers',
      chooseAsset30d: 'Choose subscription asset (30 days)',
      chooseAssetOneTime: 'Choose entry asset',
      commentPlaceholder: 'Write a comment',
      commentsCount: (count) => `Comments · ${count}`,
      commentsTitle: 'Comments',
      connectWalletFirst: 'Connect wallet',
      creatorLine: (creator) => `${creator} · Encrypted`,
      creatorPreviewActive: 'Active subscriber',
      creatorPreviewExpired: 'After expiry',
      creatorPreviewLabel: 'Subscriber preview',
      expiredBody: 'New posts no longer arrive. Everything you already read stays on your phone.',
      expiredTitle: (dayMonth) => `Access ended ${dayMonth}`,
      feeEstimateDefault: 'Solana · ≈ 0.000005 SOL',
      honestyNoUndo: 'Cannot be undone after signing in your wallet.',
      honestyOfflineAdmission:
        'Entry key arrives in seconds after Solana confirmation, even when the creator’s phone is offline.',
      honestyPublicChain:
        'Payment is public: who paid whom is visible on the Solana network. Non-custodial — paid to creator.',
      honestyUnlocks30d:
        'Unlocks new encrypted posts for 30 days. If not renewed, new posts stop arriving and read posts stay.',
      honestyUnlocksOneTime: 'Unlocks encrypted posts in this channel.',
      networkFeeLabel: 'Network fee',
      noCommentsYet: 'No comments yet.',
      noPayee: 'This channel does not take payments yet.',
      paidActiveBadge: 'Paid access',
      paidUntilBadge: (dayMonth) => `Paid until ${dayMonth}`,
      postComment: 'Reply',
      publishPost: 'Publish',
      recipientAddressLabel: (name) => `${name} wallet`,
      recipientLabel: 'Recipient',
      renewBanner: (dayMonth, price) => `Until ${dayMonth} · ${price} / 30d`,
      renewButton: 'Renew',
      reviewPayment: 'Review payment',
      reviewPill: 'Check details before signing',
      reviewTitle: 'Payment review',
      signInWallet: 'Sign in wallet',
      signTokenNote: 'You sign the token amount',
      tokenizedStockClaim:
        'Data cards for tokenized stocks. They are claims on an issuer, not shares. Not available in the US',
      trustDirectPayout: 'Funds go straight from your wallet to the creator',
      trustEncrypted: 'Messages are encrypted on your device',
      trustInstantAccess: 'Access opens in seconds after payment',
      unlocksForeverValue: (title) => `“${title}”`,
      unlocksLabel: 'Unlocks',
      unlocksUntilValue: (title, dayMonth) => `“${title}” · until ${dayMonth}`,
    },
    seekerGate: {
      confirmInWallet: 'Confirm in wallet',
      enterSpace: 'Open chat',
      entryBadge: 'Seeker owners entry',
      headerTitle: 'Invite-only chat',
      noSeekerInWallet: 'No Seeker in this wallet? Connect the wallet holding your Genesis Token or primary .skr name.',
      privacyBody: 'Only your display name and Seeker badge. Your wallet address and balance are not shown.',
      privacyInfoBody:
        'LUNKO checks your Genesis Token or primary .skr ownership once and issues a short entry pass. Other members never receive your wallet address or token balances.',
      privacyInfoTitle: 'How Seeker entry protects privacy',
      privacyTitle: 'What members see',
      requiredSgtOnly: 'A Seeker phone (Genesis Token) in your wallet.',
      requiredSgtOrSkr: 'A Seeker phone (Genesis Token) or the primary .skr name in your wallet.',
      requiredTitle: 'Required to join',
      signatureOnlyNote: 'Verification is a wallet signature, not a transfer.',
      verifiedReady: 'Seeker verified on your account.',
    },
    voiceRoom: {
      aiVoiceActive: 'AI voice translation active (leaves device)',
      aiVoiceConsentApprove: 'Turn on AI voice (leaves device)',
      aiVoiceConsentBody:
        'On-device captions run privately on your phone. Live AI voice translation sends room audio off your device to generate translated speech and marks it as AI voice.',
      aiVoiceConsentTitle: 'Voice translation leaves your device',
      aiVoiceLabel: 'Live voice translation · AI voice (opt-in)',
      aiVoiceTurnOff: 'Return to on-device captions',
      askToSpeak: 'Ask to speak',
      captionsOnDevice: (languageName) => `On-device captions · ${languageName}`,
      handRaised: 'Hand raised',
      leaveRoom: 'Leave room',
      listenerMutedHint: 'Listeners enter muted. Tap “Ask to speak” so the host can open your microphone.',
      listeningCount: (count) => `Listening · ${count}`,
      listeningSeekerCount: (count) =>
        `Listening · ${count} ${plural('en', count, { one: 'Seeker owner', other: 'Seeker owners' })}`,
      muteMic: 'Mute microphone',
      roleHost: 'Host',
      roleListener: 'Listener',
      roleSpeaker: 'Speaker',
      sampleCaption:
        '“Taras: Sharded keys keep a paid channel encrypted on every device even with thousands of readers.”',
      seekerOnlyPill: 'Seeker only',
      speakersCount: (count) => `Speakers · ${count}`,
      unmuteMic: 'Unmute microphone',
    },
  },
  uk: {
    disclosures: {
      acknowledgeAndJoinRoom: 'Увійти у відкриту кімнату',
      openChannelPublic: 'Відкритий канал публічний: його читає кожен, хто має посилання',
      openRoomPublic: 'Відкрита кімната публічна: її слухає кожен, хто має посилання',
      recordingOff: 'Запис вимкнено',
    },
    groupChat: {
      checkTokenPrompt: (symbol) => `Lunko, перевір ${symbol}`,
      confirmedAt: (clock) => `Підтверджено · ${clock}`,
      messagePlaceholder: 'Повідомлення',
      openCard: 'Картка',
      send: 'Надіслати',
      showOriginal: 'Оригінал',
      showTranslation: 'Перекласти',
      tipReceiptTitle: 'Квитанція · Подяка в чаті',
      today: 'Сьогодні',
      translated: 'Перекладено',
    },
    kinds: {
      channel: 'Канал',
      closedChannel: 'Закритий канал',
      closedChat: 'Закритий чат',
      closedRoom: 'Голосова кімната',
      group: 'Група',
      openRoom: 'Відкрита кімната',
      publicChannel: 'Публічний канал',
      room: 'Кімната',
    },
    list: {
      encryptedShort: 'Зашифровано',
      listenersCount: (count) =>
        `${count} ${plural('uk', count, { few: 'слухають', many: 'слухають', one: 'слухає', other: 'слухають' })}`,
      liveNow: (count) => `${count} зараз`,
      membersCount: (count) =>
        `${count} ${plural('uk', count, { few: 'учасники', many: 'учасників', one: 'учасник', other: 'учасника' })}`,
      newSpace: 'Новий простір',
      sample: 'Приклад',
      seekerBadge: 'Seeker',
      voiceRoomLine: (speaker) => `Голосова кімната · ${speaker} говорить`,
    },
    newSpace: {
      createChannel: 'Створити канал',
      createGroup: 'Створити закритий чат',
      createRoom: 'Створити кімнату',
      descriptionLabel: 'Опис',
      descriptionPlaceholder: 'Про що цей простір для учасників або читачів',
      disabled: 'Вимкнено',
      enabled: 'Увімкнено',
      kindChannel: 'Канал',
      kindGroup: 'Група',
      kindRoom: 'Кімната',
      nameLabel: (kindLabel) => `Назва (${kindLabel.toLowerCase()})`,
      namePlaceholderChannel: 'Нотатки Seeker',
      namePlaceholderGroup: 'Спільнота Seeker',
      namePlaceholderRoom: 'Щотижнева зустріч Seeker',
      nameRequired: 'Введи назву простору.',
      paidNeedsWallet: 'Спершу прив’яжи власний гаманець: оплата за вхід іде просто на нього.',
      price30dLabel: 'Ціна за 30 днів',
      ruleInviteSubtitle: 'Лише ті, кому ти надішлеш запрошення',
      ruleInviteTitle: 'Лише за запрошенням',
      ruleOpenRoomSubtitle: 'Слухає кожен, хто має посилання',
      ruleOpenRoomTitle: 'Відкрита кімната',
      rulePaidSubtitle: 'Оплата напряму у твій гаманець',
      rulePaidTitle: 'Платний вхід (Solana Pay)',
      rulePublicChannelSubtitle: 'Читає кожен, хто має посилання',
      rulePublicChannelTitle: 'Публічний канал',
      ruleSeekerSubtitle: 'Genesis Token або .skr',
      ruleSeekerTitle: 'Лише власники Seeker',
      screenProtectionLabel: 'Нічого не виходить (захист екрана)',
      title: 'Новий простір',
      whoCanJoin: 'Хто може увійти',
    },
    nothingLeaves: {
      androidBody:
        'Копіювання, пересилання та експорт повідомлень у цьому просторі вимкнено. На Android системний запис екрана отримує порожній кадр; іншу камеру, спрямовану на екран, зупинити неможливо.',
      copyDisabledNotice: 'Копіювання й пересилання в цьому просторі вимкнено.',
      otherOsBody:
        'Копіювання, пересилання та експорт повідомлень у цьому просторі вимкнено. На iPhone та в браузері система не вимикає знімки екрана, а іншу камеру зупинити неможливо.',
      shortOff: 'Вимкнено',
      shortOn: 'Нічого не виходить',
      title: 'Нічого не виходить',
      unavailableForPublic: 'Відкриті кімнати й публічні канали доступні кожному, хто має посилання.',
    },
    paidChannel: {
      authorPostPlaceholder: 'Напиши зашифрований допис для підписників',
      chooseAsset30d: 'Обери валюту підписки (30 днів)',
      chooseAssetOneTime: 'Обери валюту доступу',
      commentPlaceholder: 'Написати коментар',
      commentsCount: (count) => `Коментарі · ${count}`,
      commentsTitle: 'Коментарі',
      connectWalletFirst: 'Підключити гаманець',
      creatorLine: (creator) => `${creator} · Зашифровано`,
      creatorPreviewActive: 'Активна підписка',
      creatorPreviewExpired: 'Після строку',
      creatorPreviewLabel: 'Вигляд для підписника',
      expiredBody: 'Нові дописи не надходять. Усе прочитане раніше лишилося на твоєму телефоні.',
      expiredTitle: (dayMonth) => `Доступ завершився ${dayMonth}`,
      feeEstimateDefault: 'Solana · ≈ 0,000005 SOL',
      honestyNoUndo: 'Скасувати після підпису не можна.',
      honestyOfflineAdmission:
        'Ключ входу видається за секунди після підтвердження в Solana, навіть якщо телефон автора офлайн.',
      honestyPublicChain:
        'Платіж публічний: хто кому переказав, видно в мережі Solana. Некастодіально — кошти йдуть автору.',
      honestyUnlocks30d:
        'Відкриває нові зашифровані дописи на 30 днів. Без оплати далі нові не приходять, прочитане лишається.',
      honestyUnlocksOneTime: 'Відкриває зашифровані дописи в цьому каналі.',
      networkFeeLabel: 'Комісія мережі',
      noCommentsYet: 'Коментарів ще немає.',
      noPayee: 'Цей канал поки не приймає оплату.',
      paidActiveBadge: 'Оплачений доступ',
      paidUntilBadge: (dayMonth) => `Оплачено до ${dayMonth}`,
      postComment: 'Відповісти',
      publishPost: 'Опублікувати',
      recipientAddressLabel: (name) => `Гаманець ${name}`,
      recipientLabel: 'Одержувач',
      renewBanner: (dayMonth, price) => `Доступ до ${dayMonth} · ${price} / 30 дн`,
      renewButton: 'Продовжити',
      reviewPayment: 'Перевірити оплату',
      reviewPill: 'Перевір умови до підпису',
      reviewTitle: 'Перевірка оплати',
      signInWallet: 'Підписати в гаманці',
      signTokenNote: 'Підписуєш суму в токенах',
      tokenizedStockClaim:
        'Картки з даними про токенізовані акції. Це не акції, а вимоги до компанії-тримача. Недоступно у США',
      trustDirectPayout: 'Кошти йдуть із твого гаманця напряму автору',
      trustEncrypted: 'Повідомлення шифруються на твоєму пристрої',
      trustInstantAccess: 'Доступ відкривається за секунди після оплати',
      unlocksForeverValue: (title) => `«${title}»`,
      unlocksLabel: 'Що відкриває',
      unlocksUntilValue: (title, dayMonth) => `«${title}» · до ${dayMonth}`,
    },
    seekerGate: {
      confirmInWallet: 'Підтвердити в гаманці',
      enterSpace: 'Відкрити чат',
      entryBadge: 'Вхід для власників Seeker',
      headerTitle: 'Закритий чат',
      noSeekerInWallet: 'Немає Seeker у цьому гаманці? Підключи гаманець із Genesis Token або основним іменем .skr.',
      privacyBody: 'Лише твоє показуване ім’я і значок Seeker. Адресу гаманця й баланс у чаті не видно.',
      privacyInfoBody:
        'LUNKO одноразово перевіряє Genesis Token або основне ім’я .skr і видає короткий пропуск. Інші учасники ніколи не бачать адресу твого гаманця чи баланси.',
      privacyInfoTitle: 'Як вхід за Seeker захищає приватність',
      privacyTitle: 'Що бачать учасники',
      requiredSgtOnly: 'Телефон Seeker (Genesis Token) у твоєму гаманці.',
      requiredSgtOrSkr: 'Телефон Seeker (Genesis Token) або основне ім’я .skr у твоєму гаманці.',
      requiredTitle: 'Що потрібно для входу',
      signatureOnlyNote: 'Перевірка — звичайний підпис у гаманці, не переказ.',
      verifiedReady: 'Seeker підтверджено для твого облікового запису.',
    },
    voiceRoom: {
      aiVoiceActive: 'AI-переклад голосу увімкнено (залишає пристрій)',
      aiVoiceConsentApprove: 'Увімкнути AI-голос (залишає пристрій)',
      aiVoiceConsentBody:
        'Субтитри працюють приватно на твоєму телефоні. Синхронний AI-переклад голосу надсилає звук кімнати за межі пристрою для озвучення перекладу та позначає його як AI-голос.',
      aiVoiceConsentTitle: 'Переклад голосу залишає пристрій',
      aiVoiceLabel: 'Переклад голосу · AI-голос (за згодою)',
      aiVoiceTurnOff: 'Повернути субтитри на пристрої',
      askToSpeak: 'Попросити слово',
      captionsOnDevice: (languageName) => `Субтитри на пристрої · ${languageName}`,
      handRaised: 'Руку піднято',
      leaveRoom: 'Вийти з кімнати',
      listenerMutedHint:
        'Слухачі заходять із вимкненим мікрофоном. Натисни «Попросити слово», щоб ведучий надав голос.',
      listeningCount: (count) => `Слухають · ${count}`,
      listeningSeekerCount: (count) =>
        `Слухають · ${count} ${plural('uk', count, { few: 'власники', many: 'власників', one: 'власник', other: 'власника' })} Seeker`,
      muteMic: 'Вимкнути мікрофон',
      roleHost: 'Ведучий',
      roleListener: 'Слухач',
      roleSpeaker: 'Спікер',
      sampleCaption:
        '«Тарас: Розділені ключі дозволяють тримати платний канал зашифрованим на кожному пристрої навіть для тисяч читачів.»',
      seekerOnlyPill: 'Лише Seeker',
      speakersCount: (count) => `Спікери · ${count}`,
      unmuteMic: 'Увімкнути мікрофон',
    },
  },
}
