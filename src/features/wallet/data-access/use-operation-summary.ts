import type { Address, Signature } from '@solana/kit'
import { useQuery } from '@tanstack/react-query'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { type RawTransaction, summarizeOperation } from '@/features/wallet/util/operation-summary'

/** What one operation of the Activity list did to this wallet; a confirmed record never changes. */
export function useOperationSummary(address: Address, signature: string, enabled: boolean) {
  const { client, cluster } = useAppCluster()
  return useQuery({
    enabled,
    queryFn: async () => {
      // Version 1 is the newest the network serves; asking for less makes the RPC refuse a newer transaction.
      const transaction = await client.rpc
        .getTransaction(signature as Signature, {
          commitment: 'confirmed',
          encoding: 'jsonParsed',
          maxSupportedTransactionVersion: 1,
        })
        .send()
      return summarizeOperation(transaction as unknown as RawTransaction | null, address)
    },
    queryKey: ['operation-summary', cluster.id, cluster.url, address, signature],
    staleTime: Infinity,
  })
}
