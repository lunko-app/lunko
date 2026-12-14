import type { Href } from 'expo-router'

// The computer's places. Typed routes are generated from the phone's tree, so the computer's own
// addresses are named here once.

export const DESKTOP_ROUTES = {
  asset: '/asset',
  market: '/market',
  saved: '/saved',
  settings: '/settings',
} as const satisfies Record<string, string>

export type DesktopPlace = 'market' | 'saved' | 'settings'

export function placeHref(place: DesktopPlace): Href {
  return DESKTOP_ROUTES[place] as Href
}

/** The place a path belongs to: an asset is part of the Market. */
export function placeOf(pathname: string): DesktopPlace {
  if (pathname.startsWith(DESKTOP_ROUTES.saved)) return 'saved'
  if (pathname.startsWith(DESKTOP_ROUTES.settings)) return 'settings'
  return 'market'
}
