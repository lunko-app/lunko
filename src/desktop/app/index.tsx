import { Redirect } from 'expo-router'

import { placeHref } from '@/desktop/routes'

/** The window opens on the Market. */
export default function Start() {
  return <Redirect href={placeHref('market')} />
}
