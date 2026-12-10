import { type Query, type QueryKey, useQuery } from '@tanstack/react-query'
import { useCallback } from 'react'

import { receiptGaveUp, receiptPause } from '@/features/pay/util/receipt-polling'

// The one way a receipt reads its payment from the network, in a chat and in Money (T-209): it looks
// again only while the payment is still unknown, with growing pauses, and stops at the limit.

type Status = { status: string }

/** When each receipt started looking, for this run of the app: a receipt that scrolls away and back does not start over. */
const watchedSince = new Map<string, number>()

function sinceOf(id: string): number {
  const known = watchedSince.get(id)
  if (known !== undefined) return known
  const now = Date.now()
  watchedSince.set(id, now)
  return now
}

/** The last time the network answered, with a payment or with an error. */
function lastLook(state: { dataUpdatedAt: number; errorUpdatedAt: number }): number {
  return Math.max(state.dataUpdatedAt, state.errorUpdatedAt)
}

/** The query options of a receipt. Exported for the test, which runs them in a real query observer. */
export function receiptPolling<T extends Status>(key: QueryKey, read: () => Promise<T>) {
  const id = JSON.stringify(key)
  return {
    queryFn: read,
    queryKey: key,
    refetchInterval: (query: Query<T, Error, T, QueryKey>) =>
      query.state.data?.status === 'pending' ? receiptPause(lastLook(query.state) - sinceOf(id)) : false,
    staleTime: Infinity,
  }
}

/** True when the receipt has looked for the whole limit and the payment is still unknown. */
export function receiptNotFound(
  key: QueryKey,
  state: { data?: Status; dataUpdatedAt: number; errorUpdatedAt: number },
) {
  return state.data?.status === 'pending' && receiptGaveUp(lastLook(state) - sinceOf(JSON.stringify(key)))
}

function restartWatch(id: string): void {
  watchedSince.set(id, Date.now())
}

/** Starts the limit over: the person tapped "Check again". */
export function restartReceiptWatch(key: QueryKey): void {
  restartWatch(JSON.stringify(key))
}

export function useReceiptQuery<T extends Status>({
  enabled = true,
  key,
  read,
}: {
  enabled?: boolean
  key: QueryKey
  read: () => Promise<T>
}) {
  const query = useQuery({ ...receiptPolling(key, read), enabled })
  const notFound = receiptNotFound(key, {
    data: query.data,
    dataUpdatedAt: query.dataUpdatedAt,
    errorUpdatedAt: query.errorUpdatedAt,
  })
  const { refetch } = query
  const id = JSON.stringify(key)
  const checkAgain = useCallback(() => {
    restartWatch(id)
    void refetch()
  }, [id, refetch])
  return { checkAgain, notFound, query }
}
