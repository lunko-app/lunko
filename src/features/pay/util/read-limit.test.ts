import { describe, expect, it } from '@jest/globals'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'
import { waitForConfirmation } from '@/features/chats/util/practice-receipt'

import { READ_LIMIT_MS, readLimit } from './read-limit'

const SIGNATURE = '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW'

/** A read the way fetch behaves: it never answers on its own and fails once its signal aborts. */
function hangingRead(options?: { abortSignal?: AbortSignal }): Promise<never> {
  return new Promise((_, reject) => {
    options?.abortSignal?.addEventListener('abort', () => reject(new Error('aborted')))
  })
}

function clientWith(answers: ((options?: { abortSignal?: AbortSignal }) => Promise<unknown>)[]): SolanaClient {
  let call = 0
  return {
    rpc: {
      getSignatureStatuses: () => ({
        send: (options?: { abortSignal?: AbortSignal }) => {
          const answer = answers[Math.min(call, answers.length - 1)]
          call += 1
          return answer(options)
        },
      }),
    },
  } as unknown as SolanaClient
}

describe('a read on a payment path has a time limit', () => {
  it('aborts the read once the limit passes', async () => {
    const options = readLimit(20)
    expect(options.abortSignal.aborted).toBe(false)
    await new Promise((resolve) => setTimeout(resolve, 40))
    expect(options.abortSignal.aborted).toBe(true)
    expect(READ_LIMIT_MS).toBe(15_000)
  })

  it('ends the wait for the network on time even when a read hangs', async () => {
    const started = Date.now()
    const verdict = await waitForConfirmation(clientWith([hangingRead]), SIGNATURE, 300)
    expect(verdict).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(2_000)
  })

  it('looks again after a read that failed, and still sees the confirmation', async () => {
    const verdict = await waitForConfirmation(
      clientWith([
        () => Promise.reject(new Error('dropped')),
        async () => ({ value: [{ confirmationStatus: 'confirmed', err: null }] }),
      ]),
      SIGNATURE,
      5_000,
    )
    expect(verdict).toBe('confirmed')
  })

  it('still says a refused payment failed', async () => {
    const verdict = await waitForConfirmation(
      clientWith([async () => ({ value: [{ confirmationStatus: 'confirmed', err: { InstructionError: [0, 'x'] } }] })]),
      SIGNATURE,
      5_000,
    )
    expect(verdict).toBe('failed')
  })
})
