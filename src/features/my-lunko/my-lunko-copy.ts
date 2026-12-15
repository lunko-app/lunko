import type { LunkoPosition } from '@/features/my-lunko/util/features'
import type { ChatFilterId, LayoutPreset, SecondarySection, SectionPlace } from '@/features/my-lunko/util/layout'
import type { SourceLanguage } from '@/i18n/language'
import { plural } from '@/i18n/plural'
import type { IconStyle, TextWeight, WallpaperName } from '@/ui/look'

// Source dictionary for "My LUNKO". Every term follows the fixed product glossary:
// Look · Theme · Wallpaper · Layout · Bar · Bottom · Island · Top · Side · Custom ·
//     Around · Quiet · Without Lunko · Saved · Moments · Channels · Rooms · Market.

export interface MyLunkoCopy {
  /** Subtitle on the My LUNKO card inside Menu. */
  menuCardHint: string
  /** Sample preview messages at the top of My LUNKO. */
  sample: {
    peerName: string
    incoming: string
    outgoing: string
    timeIn: string
    timeOut: string
  }
  /** Look tools: Theme comes from SETTINGS_COPY.theme; these add Wallpaper, Text, Icons. */
  tools: {
    wallpaper: string
    text: string
    icons: string
  }
  wallpapers: Record<WallpaperName, string>
  photo: {
    choose: string
    change: string
    tune: string
    remove: string
    blur: string
    dim: string
    localOnly: string
  }
  text: {
    size: string
    smaller: string
    larger: string
    weight: string
    weights: Record<TextWeight, string>
    note: string
  }
  icons: Record<IconStyle, string>
  layoutSection: string
  layouts: Record<LayoutPreset, { title: string; hint: string }>
  /** Layout › Bar: «Always · Hides». */
  barMode: {
    title: string
    always: { title: string; hint: string }
    autohide: { title: string; hint: string }
  }
  /** The hiding bar's handle, read by TalkBack; the count of what is new rides on it (walletOnly.newMessages). */
  barHandle: {
    show: string
    hide: string
  }
  custom: {
    title: string
    edit: string
    barPlacement: string
    barItems: string
    barItemsHint: string
    moveUp: string
    moveDown: string
    showLabels: string
    swipeTabs: string
    sectionPlacesTitle: string
    sectionPlacesHint: string
    places: Record<SectionPlace, string>
    done: string
  }
  sections: Record<SecondarySection, { title: string; emptyTitle: string; emptyBody: string }>
  filters: Record<ChatFilterId, string>
  featuresSection: string
  allFeatures: string
  lunkoTitle: string
  lunkoPositions: Record<LunkoPosition, { title: string; hint: string }>
  walletOnly: {
    returnToBar: string
    newMessages: (count: number) => string
    openChats: string
  }
  makeYours: {
    title: string
    body: string
    open: string
    dismiss: string
  }
  resetAll: string
  resetConfirmTitle: string
  resetConfirmBody: string
  resetConfirmAction: string
  cancel: string
  /** On-screen Rearrange mode & Hidden items restore. */
  rearrange: {
    title: string
    openOnScreen: string
    openHint: string
    undo: string
    changed: string
    hide: string
    restore: string
    moveUp: string
    moveDown: string
    hiddenTitle: string
    hiddenEmpty: string
    hiddenCount: (count: number) => string
    menuFixedNote: string
    momentsYou: string
    blocks: {
      filters: string
      quick: string
      activity: string
      hints: string
    }
  }
}

const EN: MyLunkoCopy = {
  allFeatures: 'All features',
  barHandle: {
    hide: 'Hide the bar',
    show: 'Show the bar',
  },
  barMode: {
    always: { hint: 'The bar stays on screen', title: 'Always' },
    autohide: { hint: 'Folds into a handle with an arrow', title: 'Hides' },
    title: 'Bar',
  },
  cancel: 'Cancel',
  custom: {
    barItems: 'On the bar',
    barItemsHint: 'From 2 to 5 items. Chats stay on the bar.',
    barPlacement: 'Bar position',
    done: 'Done',
    edit: 'Configure Custom',
    moveDown: 'Move later',
    moveUp: 'Move earlier',
    places: {
      bar: 'On bar',
      default: 'In place',
      menu: 'In Menu',
    },
    sectionPlacesHint: 'Keep each section in its usual place, put it on the bar, or move it to Menu.',
    sectionPlacesTitle: 'Where sections live',
    showLabels: 'Show labels',
    swipeTabs: 'Swipe between sections',
    title: 'Custom layout',
  },
  featuresSection: 'Features',
  filters: {
    all: 'All',
    channels: 'Channels',
    groups: 'Groups',
    personal: 'Personal',
    rooms: 'Rooms',
  },
  icons: {
    duotone: 'Duotone',
    filled: 'Filled',
    outline: 'Outline',
  },
  layoutSection: 'Layout',
  layouts: {
    bottom: { hint: 'Icons and labels at the bottom', title: 'Bottom' },
    custom: { hint: 'Your items, order and bar place', title: 'Custom' },
    island: { hint: 'Floating pill, more room for chat', title: 'Island' },
    side: { hint: 'Left bar with sections and filters', title: 'Side' },
    top: { hint: 'Under the header, swipe or tap', title: 'Top' },
  },
  lunkoPositions: {
    around: { hint: 'Moods, empty screens and tab', title: 'Around' },
    off: { hint: 'Only Lens stays, no character', title: 'Without Lunko' },
    quiet: { hint: 'Only in its tab and when called', title: 'Quiet' },
  },
  lunkoTitle: 'Lunko',
  makeYours: {
    body: 'Pick your theme, chat wallpaper and bar layout. Everything stays on your phone.',
    dismiss: 'Not now',
    open: 'Open My LUNKO',
    title: 'Make LUNKO yours',
  },
  menuCardHint: 'Look, layout and features',
  photo: {
    blur: 'Blur',
    change: 'Change photo',
    choose: 'Choose photo',
    dim: 'Dimming',
    localOnly: 'Your photo stays on this phone and is never sent anywhere.',
    remove: 'Remove photo',
    tune: 'Adjust photo',
  },
  resetAll: 'Reset look & layout',
  resetConfirmAction: 'Reset',
  resetConfirmBody: 'Returns the Violet theme, Veil wallpaper and Bottom bar. Your feature switches stay as they are.',
  resetConfirmTitle: 'Reset look and layout?',
  sample: {
    incoming: 'Coffee at 5 near the park?',
    outgoing: 'On my way — see you there!',
    peerName: 'Olena',
    timeIn: '16:40',
    timeOut: '16:41',
  },
  sections: {
    channels: {
      emptyBody: 'Chronological channels without algorithms or ads appear here.',
      emptyTitle: 'No channels yet',
      title: 'Channels',
    },
    market: {
      emptyBody: 'Market overview, tokens and tokenized stocks.',
      emptyTitle: 'Market',
      title: 'Market',
    },
    moments: {
      emptyBody: 'Photos and videos shared only with your chosen Circles appear here.',
      emptyTitle: 'No Moments yet',
      title: 'Moments',
    },
    rooms: {
      emptyBody: 'Live voice rooms with friends and communities appear here.',
      emptyTitle: 'No rooms yet',
      title: 'Rooms',
    },
    saved: {
      emptyBody: 'Notes, links and files encrypted on your phone live here.',
      emptyTitle: 'Saved is clean',
      title: 'Saved',
    },
  },
  text: {
    larger: 'Larger text',
    note: 'Changes messages and chat lists. Amounts, buttons and payment checks stay unchanged.',
    size: 'Message size',
    smaller: 'Smaller text',
    weight: 'Weight',
    weights: {
      400: 'Light',
      500: 'Regular',
      600: 'Bold',
    },
  },
  tools: {
    icons: 'Icons',
    text: 'Text',
    wallpaper: 'Wallpaper',
  },
  walletOnly: {
    newMessages: (count) => `${count} new`,
    openChats: 'Encrypted chats stay active here',
    returnToBar: 'Return to bar',
  },
  wallpapers: {
    clean: 'Clean',
    dots: 'Dots',
    glow: 'Glow',
    photo: 'Your photo',
    veil: 'Veil',
    waves: 'Waves',
  },
  rearrange: {
    blocks: {
      activity: 'Recent transfers',
      filters: 'Chat filters',
      hints: 'Lunko hints',
      quick: 'Quick actions',
    },
    changed: 'Layout updated',
    hiddenCount: (count) => `${count} hidden`,
    hiddenEmpty: 'Nothing is hidden right now',
    hiddenTitle: 'Hidden',
    hide: 'Hide',
    menuFixedNote: 'Menu keeps a fixed order — adjust the bar below or switch tabs.',
    momentsYou: 'You',
    moveDown: 'Move down',
    moveUp: 'Move up',
    openHint: 'Or long-press the bar on any screen',
    openOnScreen: 'Rearrange on screen',
    restore: 'Restore',
    title: 'Rearrange',
    undo: 'Undo',
  },
}

const UK: MyLunkoCopy = {
  allFeatures: 'Усі функції',
  barHandle: {
    hide: 'Сховати панель',
    show: 'Показати панель',
  },
  barMode: {
    always: { hint: 'Панель лишається на екрані', title: 'Завжди' },
    autohide: { hint: 'Згортається в ручку зі стрілкою', title: 'Ховається' },
    title: 'Панель',
  },
  cancel: 'Скасувати',
  custom: {
    barItems: 'На панелі',
    barItemsHint: 'Від 2 до 5 пунктів. Чати лишаються на панелі.',
    barPlacement: 'Місце панелі',
    done: 'Готово',
    edit: 'Налаштувати «Свою»',
    moveDown: 'Нижче',
    moveUp: 'Вище',
    places: {
      bar: 'На панелі',
      default: 'На місці',
      menu: 'У Меню',
    },
    sectionPlacesHint: 'Лиши розділ на звичному місці, винеси на панель або перенеси в «Меню».',
    sectionPlacesTitle: 'Де живуть розділи',
    showLabels: 'Підписи під іконками',
    swipeTabs: 'Свайп між розділами',
    title: 'Своя розкладка',
  },
  featuresSection: 'Функції',
  filters: {
    all: 'Усі',
    channels: 'Канали',
    groups: 'Групи',
    personal: 'Особисті',
    rooms: 'Кімнати',
  },
  icons: {
    duotone: 'Двоколірні',
    filled: 'Заливка',
    outline: 'Лінія',
  },
  layoutSection: 'Розкладка',
  layouts: {
    bottom: { hint: 'Іконки з підписами внизу', title: 'Знизу' },
    custom: { hint: 'Власні пункти, порядок і місце панелі', title: 'Своя' },
    island: { hint: 'Пігулка внизу, більше місця розмові', title: 'Острівець' },
    side: { hint: 'Панель ліворуч із розділами й фільтрами', title: 'Збоку' },
    top: { hint: 'Під шапкою, свайп або дотик', title: 'Вгорі' },
  },
  lunkoPositions: {
    around: { hint: 'Стани на подіях і власна вкладка', title: 'Поруч' },
    off: { hint: 'Лише Лінза, без персонажа ніде', title: 'Без Lunko' },
    quiet: { hint: 'Лише у своїй вкладці й коли покликали', title: 'Тихо' },
  },
  lunkoTitle: 'Lunko',
  makeYours: {
    body: 'Обери тему, тло чату й розкладку панелі. Вибір лишається лише на твоєму телефоні.',
    dismiss: 'Не зараз',
    open: 'Відкрити «Мій LUNKO»',
    title: 'Зроби LUNKO своїм',
  },
  menuCardHint: 'Вигляд, розкладка й функції',
  photo: {
    blur: 'Розмиття',
    change: 'Інше фото',
    choose: 'Обрати фото',
    dim: 'Затемнення',
    localOnly: 'Твоє фото лишається на телефоні й нікуди не передається.',
    remove: 'Прибрати фото',
    tune: 'Налаштувати фото',
  },
  resetAll: 'Скинути все',
  resetConfirmAction: 'Скинути',
  resetConfirmBody: 'Поверне фіолетову тему, тло «Вуаль» і панель «Знизу». Перемикачі функцій не зміняться.',
  resetConfirmTitle: 'Скинути вигляд і розкладку?',
  sample: {
    incoming: 'Кава о п’ятій біля парку?',
    outgoing: 'Вже йду — зустрінемось там!',
    peerName: 'Олена',
    timeIn: '16:40',
    timeOut: '16:41',
  },
  sections: {
    channels: {
      emptyBody: 'Тут з’являться канали в хронологічному порядку, без алгоритмів і реклами.',
      emptyTitle: 'Каналів поки немає',
      title: 'Канали',
    },
    market: {
      emptyBody: 'Огляд ринку, токени й токенізовані акції.',
      emptyTitle: 'Ринок',
      title: 'Ринок',
    },
    moments: {
      emptyBody: 'Тут з’являться фото й відео лише для обраних тобою Кіл.',
      emptyTitle: 'Моментів поки немає',
      title: 'Моменти',
    },
    rooms: {
      emptyBody: 'Тут з’являться живі голосові кімнати з друзями й спільнотами.',
      emptyTitle: 'Кімнат поки немає',
      title: 'Кімнати',
    },
    saved: {
      emptyBody: 'Тут зберігаються нотатки, посилання й файли, зашифровані на твоєму телефоні.',
      emptyTitle: 'У «Збереженому» поки чисто',
      title: 'Збережене',
    },
  },
  text: {
    larger: 'Більший текст',
    note: 'Змінює повідомлення й списки чатів. Суми, кнопки й екран перевірки не змінюються.',
    size: 'Розмір повідомлень',
    smaller: 'Менший текст',
    weight: 'Вага шрифту',
    weights: {
      400: 'Легкий',
      500: 'Звичайний',
      600: 'Грубий',
    },
  },
  tools: {
    icons: 'Іконки',
    text: 'Текст',
    wallpaper: 'Тло',
  },
  walletOnly: {
    newMessages: (count) =>
      `${count} ${plural('uk', count, { few: 'нові', many: 'нових', one: 'нове', other: 'нового' })}`,
    openChats: 'Зашифровані чати працюють тут',
    returnToBar: 'Повернути на панель',
  },
  wallpapers: {
    clean: 'Чисте',
    dots: 'Крапки',
    glow: 'Сяйво',
    photo: 'Своє фото',
    veil: 'Вуаль',
    waves: 'Хвилі',
  },
  rearrange: {
    blocks: {
      activity: 'Останні перекази',
      filters: 'Фільтри чатів',
      hints: 'Підказки Lunko',
      quick: 'Швидкі дії',
    },
    changed: 'Розкладку змінено',
    hiddenCount: (count) => `Сховано: ${count}`,
    hiddenEmpty: 'Зараз нічого не сховано',
    hiddenTitle: 'Сховане',
    hide: 'Сховати',
    menuFixedNote: 'Порядок у «Меню» сталий — налаштуй панель унизу або відкрий іншу вкладку.',
    momentsYou: 'Ти',
    moveDown: 'Нижче',
    moveUp: 'Вище',
    openHint: 'Або затисни панель на будь-якому екрані',
    openOnScreen: 'Переставити на екрані',
    restore: 'Повернути',
    title: 'Переставити',
    undo: 'Скасувати',
  },
}

export const MY_LUNKO_COPY: Record<SourceLanguage, MyLunkoCopy> = { en: EN, uk: UK }
