import type { Address } from '@solana/kit'
import { useQuery } from '@tanstack/react-query'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { readTransaction } from '@/features/wallet/data-access/transaction-batch'
import { type RawTransaction, summarizeOperation } from '@/features/wallet/util/operation-summary'

/**
 * What one operation of the Activity list did to this wallet; a confirmed record never changes. The rows
 * drawn together are read in one request.
 */
export function useOperationSummary(address: Address, signature: string, enabled: boolean) {
  const { cluster } = useAppCluster()
  return useQuery({
    enabled,
    queryFn: async () => {
      const transaction = await readTransaction(cluster.url, signature)
      return summarizeOperation(transaction as RawTransaction | null, address)
    },
    queryKey: ['operation-summary', cluster.id, cluster.url, address, signature],
    staleTime: Infinity,
  })
}
