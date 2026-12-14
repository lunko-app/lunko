import { loadAccount } from '@/features/account/data-access/account-store'

// A cold start waits for the account to choose its first screen (+native-intent.tsx). The read starts here,
// while the rest of the app is still being loaded, so it is done by the time the router asks.
void loadAccount()
