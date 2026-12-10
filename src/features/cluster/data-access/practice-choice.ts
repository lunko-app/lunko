import type { SolanaClusterId } from '@wallet-ui/react-native-kit'
import { createMMKV } from 'react-native-mmkv'

// The person's money (H-04, S-15): real money unless they turned Practice money on in the Menu.
// The choice is its own fact on this phone. A network an older build saved (practice money was its
// default) or one picked in developer mode is not the person's choice, so the app starts on this.

const storage = createMMKV({ id: 'lunko-money' })
const KEY = 'practice-money'

export const PRACTICE_CLUSTER_ID = 'solana:devnet' as SolanaClusterId
export const REAL_CLUSTER_ID = 'solana:mainnet' as SolanaClusterId

export function readPracticeChoice(): boolean {
  return storage.getBoolean(KEY) === true
}

export function savePracticeChoice(on: boolean): void {
  storage.set(KEY, on)
}

/** The network a person's app runs on: the one their choice names. */
export function chosenClusterId(): SolanaClusterId {
  return readPracticeChoice() ? PRACTICE_CLUSTER_ID : REAL_CLUSTER_ID
}
