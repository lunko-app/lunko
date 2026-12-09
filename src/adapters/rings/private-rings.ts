// The only module that talks to the private-rings wallet (modules/private-rings): a shielded
// pool on devnet for practice money. Spends are proved on this phone; every request goes to
// Lunko Edge, which holds the provider key. The practice key is created on this phone and its
// seed stays in the phone's secure storage.
import * as SecureStore from 'expo-secure-store'

import { EDGE_URL } from '@/core/config'

import {
  type ActivityRow,
  PrivateRingsNative,
  type PrivateBalance,
  type Registration,
  rings,
  RingsError,
} from '../../../modules/private-rings'

export { RingsError }
export type { ActivityRow, PrivateBalance, Registration }

const SEED_KEY = 'lunko.practice.seed.v1'
const ACCOUNT = 'practice'

export interface PracticeAccount {
  owner: string
  registration: Registration
  /** True when this call created the practice key. */
  created: boolean
  openMs: number
}

export const privateRings = {
  /** The build contains the private-rings wallet. */
  isInBuild: (): boolean => PrivateRingsNative?.isAvailable() ?? false,

  /** Opens the practice account, creating its key on this phone the first time. */
  async openPractice(): Promise<PracticeAccount> {
    let seed = await SecureStore.getItemAsync(SEED_KEY)
    let created = false
    if (!seed) {
      const fresh = await rings({ cmd: 'newKey' })
      await SecureStore.setItemAsync(SEED_KEY, fresh.seed)
      seed = fresh.seed
      created = true
    }
    const keyDir = PrivateRingsNative?.keyDirectory() ?? ''
    const opened = await rings({ account: ACCOUNT, cmd: 'open', edge: EDGE_URL, keyDir, seed })
    return { created, openMs: opened.ms, owner: opened.owner, registration: opened.registration }
  },

  status: () => rings({ account: ACCOUNT, cmd: 'status' }),
  /** Devnet SOL from the faucet. Practice money has no value. */
  airdrop: (lamports: number) => rings({ account: ACCOUNT, cmd: 'airdrop', lamports }),
  /** Publishes the shielded address, so that others can pay this account privately. */
  register: () => rings({ account: ACCOUNT, cmd: 'register' }),
  /** Moves public SOL into the private balance. The deposit itself is public. */
  deposit: (lamports: number) => rings({ account: ACCOUNT, cmd: 'deposit', lamports }),
  /** Pays a registered account; the amount is hidden on chain, both addresses are visible. */
  send: (to: string, lamports: number) => rings({ account: ACCOUNT, cmd: 'send', lamports, to }),
  balances: () => rings({ account: ACCOUNT, cmd: 'balances' }),
  activity: () => rings({ account: ACCOUNT, cmd: 'activity' }),
  /** Downloads the proving keys a payment needs. */
  prefetch: () => rings({ account: ACCOUNT, cmd: 'prefetch' }),
  /** Account deletion: the practice account closes and its key leaves the phone. */
  async forget(): Promise<void> {
    if (privateRings.isInBuild()) await rings({ account: ACCOUNT, cmd: 'close' }).catch(() => undefined)
    await SecureStore.deleteItemAsync(SEED_KEY)
  },
}
