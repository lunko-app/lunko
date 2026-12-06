import { useLocalSearchParams } from 'expo-router'

import { RingsFeatureSpike } from '@/features/rings/rings-feature-spike'

/** A Solana address in base58: 32 to 44 characters, no 0, O, I or l. */
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

export default function HiddenAmountsTools() {
  // `lunko://tools/hidden?to=<address>` fills in the recipient, like a payment link.
  const { to } = useLocalSearchParams<{ to?: string }>()
  return <RingsFeatureSpike initialRecipient={typeof to === 'string' && ADDRESS.test(to) ? to : undefined} />
}
