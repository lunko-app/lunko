import { address, isAddress } from '@solana/kit'
import { useQuery } from '@tanstack/react-query'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { parseStockMintAccountInfo, type StockMintInspection } from '@/features/market/util/stock-multiplier'

// Reads a tokenized stock's SPL Token-2022 mint account (`scaledUiAmountConfig`, `pausableConfig`,
// `transferHook`, `defaultAccountState`) through LUNKO's existing RPC proxy (`A-10`, `H-06`).

export function useStockMintInfo(mint: string | null, enabled = true) {
  const { client } = useAppCluster()
  const valid = Boolean(mint && isAddress(mint))

  return useQuery<StockMintInspection | null>({
    enabled: enabled && valid,
    queryFn: async () => {
      if (!mint || !isAddress(mint)) return null
      const response = await client.rpc
        .getAccountInfo(address(mint), { commitment: 'confirmed', encoding: 'jsonParsed' })
        .send()
      return parseStockMintAccountInfo(response)
    },
    queryKey: ['stock-mint-info', mint],
    retry: 1,
    staleTime: 60_000,
  })
}
