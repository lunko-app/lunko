import { beforeEach, describe, expect, it } from '@jest/globals'

import { assertGenesis, forgetGenesisChecks, GENESIS_HASH, genesisNetworkOf, WrongNetwork } from './genesis'

// The node the app reads from must be on the network on screen; its first block says which one it is.

function node(hash: string) {
  const rpc = {
    asked: 0,
    getGenesisHash: () => ({
      send: async () => {
        rpc.asked += 1
        return hash
      },
    }),
  }
  return rpc
}

describe("the network's first block", () => {
  beforeEach(() => forgetGenesisChecks())

  it('names every network the app pays on, and none for a local validator', () => {
    expect(genesisNetworkOf('solana:mainnet')).toBe('mainnet')
    expect(genesisNetworkOf('mainnet-beta')).toBe('mainnet')
    expect(genesisNetworkOf('solana:devnet')).toBe('devnet')
    expect(genesisNetworkOf('devnet')).toBe('devnet')
    expect(genesisNetworkOf('solana:testnet')).toBe('testnet')
    expect(genesisNetworkOf('solana:localnet')).toBeNull()
  })

  it('lets a node on the expected network through, and asks it only once', async () => {
    const mainnet = node(GENESIS_HASH.mainnet)
    await assertGenesis(mainnet, 'mainnet')
    await assertGenesis(mainnet, 'mainnet')
    expect(mainnet.asked).toBe(1)
  })

  it('stops a node on another network, every time', async () => {
    const devnet = node(GENESIS_HASH.devnet)
    await expect(assertGenesis(devnet, 'mainnet')).rejects.toBeInstanceOf(WrongNetwork)
    await expect(assertGenesis(devnet, 'mainnet')).rejects.toBeInstanceOf(WrongNetwork)
    expect(devnet.asked).toBe(2)
  })

  it('asks a new node again, and skips a local validator', async () => {
    await assertGenesis(node(GENESIS_HASH.devnet), 'devnet')
    const other = node('11111111111111111111111111111111')
    await expect(assertGenesis(other, 'devnet')).rejects.toBeInstanceOf(WrongNetwork)
    const local = node('anything')
    await assertGenesis(local, null)
    expect(local.asked).toBe(0)
  })
})
