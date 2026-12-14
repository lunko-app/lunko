import { focusManager } from '@tanstack/react-query'
import { AppState } from 'react-native'

/**
 * Timed refreshes (prices, a payment's status) run only while the app is in front, and coming back
 * refreshes what went out of date. Without this, React Native counts the app as always in front, so
 * they ran in the background too.
 */
export function followAppFocus(): void {
  focusManager.setEventListener((setFocused) => {
    const subscription = AppState.addEventListener('change', (state) => setFocused(state === 'active'))
    return () => subscription.remove()
  })
}
