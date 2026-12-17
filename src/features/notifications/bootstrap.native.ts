import { AppRegistry, AppState, Platform } from 'react-native'
import { onWipeGuard } from '@/features/account/data-access/wipe-guard'

// Register the task before the router. Loading the messaging SDK remains lazy.
if (Platform.OS === 'android') {
  const controller = () => import('./notification-controller')
  AppRegistry.registerHeadlessTask('LunkoInboxSync', () => async (job: { epoch: string; refresh: boolean }) => {
    try {
      await (await controller()).syncNotifications(job)
    } catch {
      /* A failed sync is retried on the next app open. */
    }
  })
  onWipeGuard((wiping) => {
    if (wiping) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const live = require('./notification-controller') as typeof import('./notification-controller')
      live.suspendNotifications()
    }
  })
  const resume = () => {
    void controller()
      .then((c) => c.syncNotifications())
      .catch(() => undefined)
  }
  AppState.addEventListener('change', (s) => {
    if (s === 'active') resume()
  })
  if (AppState.currentState === 'active') resume()
}
