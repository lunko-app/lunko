import { describe, expect, it, jest } from '@jest/globals'

import { MAX_BATCH, readTransaction } from './transaction-batch'

type Call = { method: string; params: [string, unknown] }

/** A network that answers each read with its signature, or an error for the signatures in `refuse`. */
function network(refuse: string[] = [], status = 200) {
  const bodies: Call[][] = []
  const fetchOnce = jest.fn(async (_url: string, init: { body: string }) => {
    const calls = JSON.parse(init.body) as (Call & { id: number })[]
    bodies.push(calls)
    return {
      json: async () =>
        calls.map((call) =>
          refuse.includes(call.params[0])
            ? { error: { message: 'Transaction not found' }, id: call.id, jsonrpc: '2.0' }
            : { id: call.id, jsonrpc: '2.0', result: { signature: call.params[0] } },
        ),
      ok: status === 200,
      status,
    }
  })
  return { bodies, fetchOnce }
}

describe('reading the Activity list in one request', () => {
  it('sends the reads asked for together as one batch and gives each its own answer', async () => {
    const { bodies, fetchOnce } = network()
    const answers = await Promise.all(
      ['a', 'b', 'c'].map((s) => readTransaction('https://edge.test/rpc', s, fetchOnce)),
    )
    expect(fetchOnce).toHaveBeenCalledTimes(1)
    expect(bodies[0].map((call) => [call.method, call.params[0]])).toEqual([
      ['getTransaction', 'a'],
      ['getTransaction', 'b'],
      ['getTransaction', 'c'],
    ])
    expect(bodies[0][0].params[1]).toEqual({
      commitment: 'confirmed',
      encoding: 'jsonParsed',
      maxSupportedTransactionVersion: 1,
    })
    expect(answers).toEqual([{ signature: 'a' }, { signature: 'b' }, { signature: 'c' }])
  })

  it('splits a long list into batches the server takes', async () => {
    const { bodies, fetchOnce } = network()
    const signatures = Array.from({ length: 25 }, (_, index) => `s${index}`)
    await Promise.all(signatures.map((s) => readTransaction('https://edge.test/rpc', s, fetchOnce)))
    expect(bodies.map((body) => body.length)).toEqual([MAX_BATCH, 5])
  })

  it('fails only the read the network refused', async () => {
    const { fetchOnce } = network(['b'])
    const [a, b] = await Promise.allSettled(
      ['a', 'b'].map((s) => readTransaction('https://edge.test/rpc', s, fetchOnce)),
    )
    expect(a).toEqual({ status: 'fulfilled', value: { signature: 'a' } })
    expect(b.status).toBe('rejected')
  })

  it('fails every read of a batch the network did not take', async () => {
    const { fetchOnce } = network([], 503)
    const settled = await Promise.allSettled(
      ['a', 'b'].map((s) => readTransaction('https://edge.test/rpc', s, fetchOnce)),
    )
    expect(settled.map((item) => item.status)).toEqual(['rejected', 'rejected'])
  })

  it('keeps reads for different networks apart', async () => {
    const { fetchOnce } = network()
    await Promise.all([
      readTransaction('https://edge.test/rpc/devnet', 'a', fetchOnce),
      readTransaction('https://edge.test/rpc/mainnet', 'b', fetchOnce),
    ])
    expect(fetchOnce).toHaveBeenCalledTimes(2)
  })
})
