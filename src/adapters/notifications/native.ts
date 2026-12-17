import { PermissionsAndroid, Platform } from 'react-native'

export type ClientSettings = { project: string; sender: string; appId: string; key: string }

interface NativeWake {
  available(): boolean
  permitted(): boolean
  activate(epoch: string): void
  stop(): void
  register(project: string, id: string, sender: string, key: string): Promise<string>
  unregister(project: string, id: string, sender: string, key: string): Promise<void>
  /** `channel` names the Android channel in the phone's settings; `title` is the alert itself. */
  show(epoch: string, title: string, channel: string, quiet: boolean): boolean
}

export function nativeWake(): NativeWake | null {
  if (Platform.OS !== 'android') return null
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const core = require('expo-modules-core') as { requireOptionalNativeModule?: <T>(name: string) => T | null }
    return core.requireOptionalNativeModule?.<NativeWake>('LunkoWake') ?? null
  } catch {
    return null
  }
}

export async function askForNotifications() {
  if (Platform.OS !== 'android') return false
  if (Platform.Version < 33) return true
  return (
    (await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS)) ===
    PermissionsAndroid.RESULTS.GRANTED
  )
}
