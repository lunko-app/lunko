import { effectiveStartTab, type Features, type StartTab } from '@/features/my-lunko/util/features'

/** The address of each start tab. The bare root "/" is Money's own address: its group adds no segment. */
export const START_ROUTES: Readonly<Record<StartTab, string>> = { chats: '/chats', lunko: '/lunko', money: '/(wallet)' }

/**
 * The path a launch from the home screen opens: the start tab the person chose in My LUNKO, or null when
 * that is Money, which the bare root already is.
 */
export function launchRoute(features: Features): string | null {
  const start = effectiveStartTab(features)
  return start === 'money' ? null : START_ROUTES[start]
}
