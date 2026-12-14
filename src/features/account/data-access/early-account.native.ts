import { loadAccount } from '@/features/account/data-access/account-store'
import { holdStartUntil, readWipeMark } from '@/features/account/data-access/wipe-guard'

// A wipe of this phone that did not go through finishes before the account is read: its steps run again
// here, before any screen. The wipe module is read only then, so an ordinary start does not load it.
if (readWipeMark()) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { resumeWipe } = require('@/features/account/data-access/wipe-phone') as typeof import('./wipe-phone')
  // Nothing is loaded yet and the wallet session lives in a store the wipe clears, so both hooks do nothing.
  holdStartUntil(resumeWipe({ forgetLoaded: () => undefined, forgetWallet: async () => undefined }))
}

// A cold start waits for the account to choose its first screen (+native-intent.tsx). The read starts here,
// while the rest of the app is still being loaded, so it is done by the time the router asks.
void loadAccount()
