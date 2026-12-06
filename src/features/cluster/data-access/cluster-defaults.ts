import type { SolanaClusterId } from '@wallet-ui/react-native-kit'

import { EDGE_RPC_URL } from '@/core/config'

// Devnet and mainnet go through the Lunko Edge proxy. Edge does not serve testnet or a local
// validator: those take an address typed in the device check screens.
export const DEFAULT_CLUSTERS = [
  {
    id: 'solana:devnet' as SolanaClusterId,
    label: 'Devnet',
    url: EDGE_RPC_URL.devnet,
  },
  {
    id: 'solana:testnet' as SolanaClusterId,
    label: 'Testnet',
    url: '',
  },
  {
    id: 'solana:localnet' as SolanaClusterId,
    label: 'Localhost',
    url: '',
  },
  {
    id: 'solana:mainnet' as SolanaClusterId,
    label: 'Mainnet',
    url: EDGE_RPC_URL.mainnet,
  },
] as const satisfies readonly { id: SolanaClusterId; label: string; url: string }[]

// Earlier builds saved the public RPC addresses and empty fields as settings. They mean "the
// default", so an updated app moves to the Edge proxy instead of keeping them.
const LEGACY_DEFAULT_URLS: ReadonlySet<string> = new Set([
  '',
  'https://api.devnet.solana.com',
  'https://api.testnet.solana.com',
  'https://api.mainnet-beta.solana.com',
])

function defaultUrl(clusterId: SolanaClusterId | string): string {
  return DEFAULT_CLUSTERS.find((cluster) => cluster.id === clusterId)?.url ?? ''
}

/** The address a cluster uses: one typed in the device check screens, else the build's default. */
export function resolveClusterUrl(clusterId: SolanaClusterId | string, storedUrl: string | undefined): string {
  const typed = storedUrl?.trim()
  return typed === undefined || LEGACY_DEFAULT_URLS.has(typed) ? defaultUrl(clusterId) : typed
}

/** What is saved for a cluster: nothing for the default address, the typed address otherwise. */
export function savedClusterUrl(clusterId: SolanaClusterId | string, url: string): string | undefined {
  return url === defaultUrl(clusterId) ? undefined : url
}
