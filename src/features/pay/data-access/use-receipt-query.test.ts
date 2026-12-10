import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'
import { QueryClient, QueryObserver } from '@tanstack/query-core'

import { receiptNotFound, receiptPolling, restartReceiptWatch } from '@/features/pay/data-access/use-receipt-query'
import { RECEIPT_LOOK_LIMIT_MS } from '@/features/pay/util/receipt-polling'

// A receipt whose payment the network never shows (it did not go through, or a test network dropped it)
// must stop asking the network (T-209). The receipt in a chat and the one in Money take their query
// options from receiptPolling; this runs those very options in a real query observer on a fake clock.

type Receipt = { status: 'pending' } | { status: 'confirmed' }

const TEN_MINUTES = 10 * 60_000

let client: QueryClient
let stop: (() => void) | null = null
let keyIndex = 0

function watch(read: () => Promise<Receipt>) {
  const key = ['receipt-test', keyIndex++]
  const observer = new QueryObserver(client, receiptPolling(key, read))
  stop = observer.subscribe(() => undefined)
  return { key, observer }
}

async function wait(ms: number) {
  await jest.advanceTimersByTimeAsync(ms)
}

beforeEach(() => {
  jest.useFakeTimers()
  client = new QueryClient({ defaultOptions: { queries: { gcTime: Infinity } } })
})

afterEach(() => {
  stop?.()
  stop = null
  client.clear()
  jest.useRealTimers()
})

describe('a receipt looking for its payment', () => {
  it('stops asking the network once the limit has passed', async () => {
    const read = jest.fn(async (): Promise<Receipt> => ({ status: 'pending' }))
    const { key, observer } = watch(read)

    await wait(RECEIPT_LOOK_LIMIT_MS + 1_000)
    const atLimit = read.mock.calls.length
    // Growing pauses: a handful of looks in a minute and a half, not one every two seconds (45).
    expect(atLimit).toBeGreaterThanOrEqual(5)
    expect(atLimit).toBeLessThanOrEqual(15)

    await wait(TEN_MINUTES)
    expect(read.mock.calls.length).toBe(atLimit)
    expect(receiptNotFound(key, observer.getCurrentResult())).toBe(true)
  })

  it('stops as soon as the payment is found', async () => {
    let looks = 0
    const read = jest.fn(async (): Promise<Receipt> => (++looks >= 3 ? { status: 'confirmed' } : { status: 'pending' }))
    const { key, observer } = watch(read)

    await wait(TEN_MINUTES)
    expect(read).toHaveBeenCalledTimes(3)
    expect(observer.getCurrentResult().data).toEqual({ status: 'confirmed' })
    expect(receiptNotFound(key, observer.getCurrentResult())).toBe(false)
  })

  it('looks again for one more limit when the person checks again, then stops', async () => {
    const read = jest.fn(async (): Promise<Receipt> => ({ status: 'pending' }))
    const { key, observer } = watch(read)
    await wait(RECEIPT_LOOK_LIMIT_MS + 1_000)
    const firstRound = read.mock.calls.length

    restartReceiptWatch(key)
    await observer.refetch()
    expect(receiptNotFound(key, observer.getCurrentResult())).toBe(false)
    await wait(RECEIPT_LOOK_LIMIT_MS + 1_000)
    const secondRound = read.mock.calls.length - firstRound
    expect(secondRound).toBeGreaterThanOrEqual(5)
    expect(secondRound).toBeLessThanOrEqual(15)

    await wait(TEN_MINUTES)
    expect(read.mock.calls.length).toBe(firstRound + secondRound)
    expect(receiptNotFound(key, observer.getCurrentResult())).toBe(true)
  })

  it('stops too when the network keeps failing after a first answer', async () => {
    let looks = 0
    const read = jest.fn(async (): Promise<Receipt> => {
      if (++looks === 1) return { status: 'pending' }
      throw new Error('offline')
    })
    const observer = new QueryObserver(client, { ...receiptPolling(['receipt-test', keyIndex++], read), retry: false })
    stop = observer.subscribe(() => undefined)

    await wait(RECEIPT_LOOK_LIMIT_MS + 1_000)
    const atLimit = read.mock.calls.length
    await wait(TEN_MINUTES)
    expect(read.mock.calls.length).toBe(atLimit)
  })
})
