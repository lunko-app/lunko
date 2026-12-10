import type { ImageSourcePropType } from 'react-native'

// The invite link's preview card, small, in each language of the invite page: the sheet shows the person how a
// friend will see the link. Made by the site's scripts/invite-card.mjs from the same card the messengers show.

const THUMBS: Record<string, ImageSourcePropType> = {
  de: require('@/assets/images/invite/invite-card-de.jpg'),
  en: require('@/assets/images/invite/invite-card-en.jpg'),
  es: require('@/assets/images/invite/invite-card-es.jpg'),
  et: require('@/assets/images/invite/invite-card-et.jpg'),
  fr: require('@/assets/images/invite/invite-card-fr.jpg'),
  id: require('@/assets/images/invite/invite-card-id.jpg'),
  lt: require('@/assets/images/invite/invite-card-lt.jpg'),
  lv: require('@/assets/images/invite/invite-card-lv.jpg'),
  pl: require('@/assets/images/invite/invite-card-pl.jpg'),
  pt: require('@/assets/images/invite/invite-card-pt.jpg'),
  ru: require('@/assets/images/invite/invite-card-ru.jpg'),
  tr: require('@/assets/images/invite/invite-card-tr.jpg'),
  uk: require('@/assets/images/invite/invite-card-uk.jpg'),
  vi: require('@/assets/images/invite/invite-card-vi.jpg'),
}

export function inviteCardThumb(language: string): ImageSourcePropType {
  return THUMBS[language] ?? THUMBS.en
}
