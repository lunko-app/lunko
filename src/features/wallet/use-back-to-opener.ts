import { useFocusEffect, useNavigation } from 'expo-router'
import { useCallback } from 'react'
import { BackHandler } from 'react-native'

import { type OpenerTab, openerTab } from '@/features/wallet/util/opener-tab'

/**
 * Back from a Money screen that a chat or Lens opened returns there, not to Money. The swap and the asset pages live
 * in Money's stack, so a plain back step would land on Money's home. With `from` set by the opener, the system back
 * and the screen's own back go to the opener's tab, which keeps its open chat, and the screen leaves Money's stack.
 * Returns undefined when Money itself opened the screen: then the ordinary back step is right.
 */
export function useBackToOpener(from: string | string[] | undefined): (() => void) | undefined {
  const navigation = useNavigation()
  const tab = openerTab(from)

  const back = useCallback(() => {
    if (tab) backToTab(navigation, tab)
  }, [navigation, tab])

  useFocusEffect(
    useCallback(() => {
      if (!tab) return undefined
      const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
        back()
        return true
      })
      return () => subscription.remove()
    }, [back, tab]),
  )

  return tab ? back : undefined
}

/** The part of a screen's navigation that the step back uses. */
export type BackNavigation = {
  getParent: () =>
    { getState: () => { routeNames: readonly string[] } | undefined; navigate: (name: string) => void } | undefined
  getState: () => { routes: readonly unknown[] } | undefined
  goBack: () => void
  dispatch: (action: { payload: { name: string }; type: 'REPLACE' }) => void
}

/**
 * Focuses the opener's tab, which keeps its own open screen (the chat), then drops this screen from Money's stack,
 * so Money does not show it on the next visit. A tab switched off since (Lens) leaves the ordinary back step.
 * Opened before Money was ever shown, the screen is its stack's only route and a step back has nothing to drop it
 * for, so Money's home takes its place.
 */
export function backToTab(navigation: BackNavigation, tab: OpenerTab): void {
  const tabs = navigation.getParent()
  if (tabs?.getState()?.routeNames.includes(tab)) tabs.navigate(tab)
  if ((navigation.getState()?.routes.length ?? 0) > 1) navigation.goBack()
  else navigation.dispatch({ payload: { name: 'index' }, type: 'REPLACE' })
}
