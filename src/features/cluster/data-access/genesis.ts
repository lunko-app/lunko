/**
 * Each Solana network is named by the hash of its first block. Before a transaction goes to the wallet, the app asks
 * the node it reads from for that hash: a node that answers for another network (a mainnet payment read from a
 * devnet node, a proxy pointed at the wrong place) stops the payment before anything is signed.
 */
export const GENESIS_HASH = {
  devnet: 'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG',
  mainnet: '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d',
  testnet: '4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY',
} as const

export type GenesisNetwork = keyof typeof GENESIS_HASH

/** The network a cluster id or a payment request names; null for a local validator, whose hash is its own. */
export function genesisNetworkOf(name: string): GenesisNetwork | null {
  if (name === 'solana:mainnet' || name === 'mainnet-beta' || name === 'mainnet') return 'mainnet'
  if (name === 'solana:devnet' || name === 'devnet') return 'devnet'
  if (name === 'solana:testnet' || name === 'testnet') return 'testnet'
  return null
}

/** The node answered for another network than the one on screen: nothing was signed or sent. */
export class WrongNetwork extends Error {
  constructor(readonly expected: GenesisNetwork) {
    super(`the node is not on ${expected}`)
    this.name = 'WrongNetwork'
  }
}

type GenesisRpc = { getGenesisHash: () => { send: (options?: { abortSignal?: AbortSignal }) => Promise<string> } }

/**
 * One answer per node: the hash of a network never changes, so each client's node is asked once while the app runs.
 * A new client (another network, another node) is asked again.
 */
let confirmed = new WeakMap<object, Set<GenesisNetwork>>()

/**
 * Throws WrongNetwork when the node's first block is not the expected network's. A node that does not answer throws
 * its own error, as any other read before a payment does. A local validator is not checked.
 */
export async function assertGenesis(
  rpc: GenesisRpc,
  network: GenesisNetwork | null,
  options?: { abortSignal?: AbortSignal },
): Promise<void> {
  if (network === null) return
  if (confirmed.get(rpc)?.has(network)) return
  const hash = await rpc.getGenesisHash().send(options)
  if (hash !== GENESIS_HASH[network]) throw new WrongNetwork(network)
  confirmed.set(rpc, new Set([...(confirmed.get(rpc) ?? []), network]))
}

/** For tests: forget what was confirmed. */
export function forgetGenesisChecks(): void {
  confirmed = new WeakMap()
}
