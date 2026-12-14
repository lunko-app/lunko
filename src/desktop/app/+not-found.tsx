import { Redirect } from 'expo-router'

import { placeHref } from '@/desktop/routes'

/** An address the computer does not have (a phone link, say) opens the Market. */
export default function NotFound() {
  return <Redirect href={placeHref('market')} />
}
