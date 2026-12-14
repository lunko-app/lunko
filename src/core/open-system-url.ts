import { Linking } from 'react-native'

/** Hands an address the caller has already checked to the system, which opens its own app for it. */
export async function openSystemUrl(url: string): Promise<void> {
  await Linking.openURL(url)
}
