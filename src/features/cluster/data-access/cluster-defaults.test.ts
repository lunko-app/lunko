import { describe, expect, it, jest } from '@jest/globals'

import { EDGE_RPC_URL } from '@/core/config'
import { DEFAULT_CLUSTERS, resolveClusterUrl, savedClusterUrl } from '@/features/cluster/data-access/cluster-defaults'

// babel-jest hoists this mock above the imports.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { edgeUrl: 'https://edge.test', identityUri: 'https://lunko.app' } } },
}))

describe('cluster defaults', () => {
  it('send devnet and mainnet through the Lunko Edge proxy, and nothing to a public RPC', () => {
    expect(EDGE_RPC_URL.devnet).toBe('https://edge.test/rpc/devnet')
    expect(resolveClusterUrl('solana:devnet', undefined)).toBe(EDGE_RPC_URL.devnet)
    expect(resolveClusterUrl('solana:mainnet', undefined)).toBe(EDGE_RPC_URL.mainnet)
    expect(resolveClusterUrl('solana:testnet', undefined)).toBe('')
    for (const cluster of DEFAULT_CLUSTERS) expect(cluster.url).not.toMatch(/solana\.com/)
  })

  it('move settings saved by earlier builds from public RPC addresses to the proxy', () => {
    expect(resolveClusterUrl('solana:devnet', 'https://api.devnet.solana.com')).toBe(EDGE_RPC_URL.devnet)
    expect(resolveClusterUrl('solana:mainnet', '')).toBe(EDGE_RPC_URL.mainnet)
    expect(resolveClusterUrl('solana:testnet', 'https://api.testnet.solana.com')).toBe('')
  })

  it('keep an address typed in the device check screens and save only that one', () => {
    expect(resolveClusterUrl('solana:localnet', ' http://10.0.2.2:8899 ')).toBe('http://10.0.2.2:8899')
    expect(savedClusterUrl('solana:localnet', 'http://10.0.2.2:8899')).toBe('http://10.0.2.2:8899')
    expect(savedClusterUrl('solana:devnet', EDGE_RPC_URL.devnet)).toBeUndefined()
  })
})
