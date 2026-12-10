import { describe, expect, it, jest } from '@jest/globals'

import { EDGE_RPC_URL } from '@/core/config'
import { createClusterStore } from '@/features/cluster/data-access/cluster-store'
import type { SyncCache } from '@/features/cluster/data-access/sync-cache'

// babel-jest hoists these mocks above the imports.
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { extra: { edgeUrl: 'https://edge.test', identityUri: 'https://lunko.app' } } },
}))
jest.mock('@wallet-ui/react-native-kit', () => {
  const cluster =
    (id: string) =>
    ({ label, url }: { label: string; url: string }) => ({ id, label, url })
  return {
    createSolanaDevnet: cluster('solana:devnet'),
    createSolanaLocalnet: cluster('solana:localnet'),
    createSolanaMainnet: cluster('solana:mainnet'),
    createSolanaTestnet: cluster('solana:testnet'),
  }
})
// nanostores ships only ES modules, which this jest setup does not transform: a plain stand-in.
jest.mock('nanostores', () => {
  const atom = <T>(initial: T) => {
    let value = initial
    return {
      get: () => value,
      set: (next: T) => {
        value = next
      },
    }
  }
  const computed = <T>(stores: { get(): unknown }[], read: (...values: never[]) => T) => ({
    get: () => read(...(stores.map((store) => store.get()) as never[])),
  })
  return { atom, computed }
})

// H-04: payments run on real money (mainnet) by default; practice money (devnet) is the exception
// a person or developer mode chooses. A build for people resets to the default at every start.

function memoryCache(initial?: unknown): SyncCache<unknown> & { saved(): unknown } {
  let value = initial
  return {
    clear: () => {
      value = undefined
    },
    get: () => value,
    saved: () => value,
    set: (next) => {
      value = next
    },
  }
}

describe('cluster store', () => {
  it('starts a fresh install on real money, through the Lunko Edge proxy', () => {
    const store = createClusterStore({ cache: memoryCache() })
    expect(store.$clusterId.get()).toBe('solana:mainnet')
    expect(store.$cluster.get()).toMatchObject({ id: 'solana:mainnet', url: EDGE_RPC_URL.mainnet })
  })

  it('goes back to real money when the clusters are reset', () => {
    const cache = memoryCache()
    const store = createClusterStore({ cache })
    store.setCluster('solana:devnet' as never)
    expect(store.$clusterId.get()).toBe('solana:devnet')
    store.resetClusters()
    expect(store.$clusterId.get()).toBe('solana:mainnet')
    expect(cache.saved()).toMatchObject({ clusterId: 'solana:mainnet' })
  })

  it('keeps practice money chosen earlier until the app resets it', () => {
    const store = createClusterStore({ cache: memoryCache({ clusterId: 'solana:devnet' }) })
    expect(store.$clusterId.get()).toBe('solana:devnet')
  })

  it('falls back to real money when the saved network has no address', () => {
    const store = createClusterStore({ cache: memoryCache({ clusterId: 'solana:testnet' }) })
    expect(store.$clusterId.get()).toBe('solana:mainnet')
  })

  it('resets onto the network the person chose, with the build’s addresses', () => {
    const cache = memoryCache()
    const store = createClusterStore({ cache })
    store.updateClusterUrl('solana:devnet' as never, 'http://10.0.2.2:8899')
    store.resetClusters('solana:devnet' as never)
    expect(store.$cluster.get()).toMatchObject({ id: 'solana:devnet', url: EDGE_RPC_URL.devnet })
    expect(cache.saved()).toMatchObject({ clusterId: 'solana:devnet' })
    // A network with no address (testnet without one typed in developer mode) is no choice: real money.
    store.resetClusters('solana:testnet' as never)
    expect(store.$clusterId.get()).toBe('solana:mainnet')
  })
})
