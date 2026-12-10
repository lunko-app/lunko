import type { Address } from '@solana/kit'
import { useQuery } from '@tanstack/react-query'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { readWalletTokens } from '@/features/wallet/util/wallet-tokens'

export type { TokenHolding } from '@/features/wallet/util/wallet-tokens'

/** The wallet's tokens other than SOL; read only when asked for, on real money. */
export function useWalletTokens(owner: Address, enabled: boolean) {
  const { client, cluster } = useAppCluster()
  return useQuery({
    enabled,
    queryFn: () => readWalletTokens(client, owner),
    queryKey: ['wallet-tokens', cluster.id, owner],
  })
}
