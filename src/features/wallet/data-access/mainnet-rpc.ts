import { createSolanaRpc } from '@solana/kit'

import { EDGE_RPC_URL } from '@/core/config'

// .skr domains and Seeker Genesis Tokens live on mainnet no matter which cluster the app targets.
// The calls go through Lunko Edge like every other RPC call.
export const mainnetRpc = createSolanaRpc(EDGE_RPC_URL.mainnet)
