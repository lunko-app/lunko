import { describe, expect, it } from '@jest/globals'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'

import { lamportsToSol, readPracticeReceipt } from './practice-receipt'

const SIGNATURE = '5VERv8NMvzbJMEkV8xnrLkEaWRtSz9CosKDYjCJjBRnbJLgp8uirBgmQpjKhoR4tjF3ZpRzrFmBV6UjKdiSZkQUW'

function clientAnswering(transaction: unknown): SolanaClient {
  return { rpc: { getTransaction: () => ({ send: async () => transaction }) } } as unknown as SolanaClient
}

describe('practice receipt', () => {
  it('reads who paid whom and how much from the chain', async () => {
    const receipt = await readPracticeReceipt(
      clientAnswering({
        blockTime: 1765000000n,
        meta: { err: null },
        transaction: {
          message: {
            instructions: [
              {
                parsed: { info: { destination: 'B', lamports: 1_000_000n, source: 'A' }, type: 'transfer' },
                program: 'system',
              },
            ],
          },
        },
      }),
      SIGNATURE,
    )
    expect(receipt).toEqual({
      blockTime: 1765000000,
      destination: 'B',
      lamports: 1_000_000n,
      source: 'A',
      status: 'confirmed',
    })
  })

  it('waits while the network has no transaction and reports a failed one', async () => {
    expect(await readPracticeReceipt(clientAnswering(null), SIGNATURE)).toEqual({ status: 'pending' })
    expect(
      await readPracticeReceipt(
        clientAnswering({
          blockTime: null,
          meta: { err: { InstructionError: [0, 'Custom'] } },
          transaction: { message: { instructions: [] } },
        }),
        SIGNATURE,
      ),
    ).toEqual({ status: 'failed' })
  })

  it('writes lamports as SOL without trailing zeros', () => {
    expect(lamportsToSol(1_000_000n)).toBe('0.001')
    expect(lamportsToSol(2_500_000_000n)).toBe('2.5')
    expect(lamportsToSol(1_000_000_000n)).toBe('1')
  })
})
