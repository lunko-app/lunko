// A wipe of this phone: the wallet connection this phone keeps goes. The wallet kit keeps it under one key of
// the app's async storage (its default authorization cache); removing the key forgets the connection on this
// phone only. The wallet app is not opened, and the wallet itself and its funds are untouched.

/** The key the wallet kit keeps its authorization under (its default). */
export const WALLET_AUTHORIZATION_KEY = 'authorization-cache'

export async function forgetWalletOnDevice(): Promise<void> {
  // Read only when a wipe runs; the kit brings this storage in as its own dependency.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const storage = require('@react-native-async-storage/async-storage') as {
    default: { removeItem(key: string): Promise<void> }
  }
  await storage.default.removeItem(WALLET_AUTHORIZATION_KEY)
}
