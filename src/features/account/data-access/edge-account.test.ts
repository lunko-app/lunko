import { afterEach, describe, expect, it, jest } from '@jest/globals'

import { checkHandle, claimHandle, EdgeBusyError, EdgeError, EdgeUnreachableError } from './edge-account'

// Hoisted above the imports by Jest: the account client reads the Edge address from the app config,
// and the device key lives in the phone's secure store, which jest has not got.
jest.mock('@/core/config', () => ({ EDGE_URL: 'http://edge.test' }))
jest.mock('@/features/account/data-access/device-key', () => ({
  loadDeviceKey: async () => ({ publicKeyHex: 'ab'.repeat(32), sign: async () => 'cd'.repeat(64) }),
}))

// Every answer here is one Lunko Edge 0.2 gives for names (server/edge/src/reservation-routes.ts):
// the status, the body and the `retry-after` header as they come over the wire.

interface Answer {
  status: number
  body: unknown
  retryAfter?: string
}

interface Asked {
  url: string
  method: string | undefined
  body: unknown
}

const realFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = realFetch
})

/** Edge as the app meets it: a fresh challenge for every signed request, and `answer` for the names. */
function edgeAnswers(answer: Answer): Asked[] {
  const asked: Asked[] = []
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    asked.push({ body: init.body === undefined ? undefined : JSON.parse(String(init.body)), method: init.method, url })
    const { body, retryAfter, status } = url.endsWith('/auth/challenge')
      ? { body: { nonce: '1765000000.challenge' }, status: 200 }
      : answer
    return {
      headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? (retryAfter ?? null) : null) },
      json: async () => body,
      ok: status >= 200 && status < 300,
      status,
    } as unknown as Response
  }) as typeof fetch
  return asked
}

/** What `run` threw, to look at more than its class. */
async function thrownBy(run: () => Promise<unknown>): Promise<unknown> {
  try {
    await run()
  } catch (error) {
    return error
  }
  throw new Error('nothing was thrown')
}

describe('checkHandle: GET /names/:handle', () => {
  it('asks for the handle in the path, and nothing about who asks', async () => {
    const asked = edgeAnswers({ body: { available: true, handle: 'anna' }, status: 200 })

    await checkHandle('anna')

    expect(asked).toEqual([{ body: undefined, method: 'GET', url: 'http://edge.test/names/anna' }])
  })

  it('reads a free handle', async () => {
    edgeAnswers({ body: { available: true, handle: 'anna' }, status: 200 })

    await expect(checkHandle('anna')).resolves.toEqual({ available: true })
  })

  it.each(['taken', 'reserved', 'look_alike', 'held_for_skr'] as const)(
    'keeps the reason Edge gives for a handle that is not free: %s',
    async (reason) => {
      edgeAnswers({ body: { available: false, handle: 'anna', reason }, status: 200 })

      await expect(checkHandle('anna')).resolves.toEqual({ available: false, reason })
    },
  )

  it('reads a reason this version does not know yet as taken: still not free', async () => {
    edgeAnswers({ body: { available: false, handle: 'anna', reason: 'newer_reason' }, status: 200 })

    await expect(checkHandle('anna')).resolves.toEqual({ available: false, reason: 'taken' })
  })

  it('reads 400 invalid_handle as a handle the rules refuse, with the rule it breaks', async () => {
    edgeAnswers({ body: { error: 'invalid_handle', message: 'handle: …', rule: 'start' }, status: 400 })
    await expect(checkHandle('1anna')).resolves.toEqual({ available: false, reason: 'invalid', rule: 'start' })

    edgeAnswers({ body: { error: 'invalid_handle', message: 'handle: …', rule: 'end' }, status: 400 })
    await expect(checkHandle('anna_')).resolves.toEqual({ available: false, reason: 'invalid', rule: 'end' })

    edgeAnswers({ body: { error: 'invalid_handle', message: 'handle: …', rule: 'length' }, status: 400 })
    await expect(checkHandle('a'.repeat(21))).resolves.toEqual({
      available: false,
      reason: 'invalid',
      rule: 'too_long',
    })
  })

  it('keeps a 400 invalid_handle with a rule it does not know as refused, without a rule', async () => {
    edgeAnswers({ body: { error: 'invalid_handle', message: 'handle: …', rule: 'shape' }, status: 400 })

    await expect(checkHandle('anna')).resolves.toEqual({ available: false, reason: 'invalid', rule: null })
  })

  it('reads 503 name_check_unavailable as "try again later", with the seconds from retry-after', async () => {
    edgeAnswers({ body: { error: 'name_check_unavailable', message: '…' }, retryAfter: '60', status: 503 })

    const error = await thrownBy(() => checkHandle('anna'))

    expect(error).toBeInstanceOf(EdgeBusyError)
    expect(error).toMatchObject({ code: 'name_check_unavailable', retryAfterSeconds: 60, status: 503 })
  })

  it('reads 429 rate_limited as "try again later" too', async () => {
    edgeAnswers({ body: { error: 'rate_limited', message: 'too many requests' }, retryAfter: '12', status: 429 })

    const error = await thrownBy(() => checkHandle('anna'))

    expect(error).toBeInstanceOf(EdgeBusyError)
    expect(error).toMatchObject({ code: 'rate_limited', retryAfterSeconds: 12, status: 429 })
  })

  it('keeps no seconds when retry-after is missing or not a number of seconds', async () => {
    edgeAnswers({ body: { error: 'name_check_unavailable' }, status: 503 })
    await expect(thrownBy(() => checkHandle('anna'))).resolves.toMatchObject({ retryAfterSeconds: null })

    edgeAnswers({ body: { error: 'name_check_unavailable' }, retryAfter: 'Wed, 09 Dec 2026 10:00:00 GMT', status: 503 })
    await expect(thrownBy(() => checkHandle('anna'))).resolves.toMatchObject({ retryAfterSeconds: null })
  })

  it('reads any other refusal as a plain error, not as "try again later"', async () => {
    edgeAnswers({ body: { error: 'internal' }, status: 500 })

    const error = await thrownBy(() => checkHandle('anna'))

    expect(error).toBeInstanceOf(EdgeError)
    expect(error).not.toBeInstanceOf(EdgeBusyError)
  })

  it('reads no answer at all as "Edge cannot be reached"', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('Network request failed')
    }) as typeof fetch

    await expect(checkHandle('anna')).rejects.toBeInstanceOf(EdgeUnreachableError)
  })
})

describe('claimHandle: POST /names', () => {
  it('signs the claim with the device key over a fresh challenge', async () => {
    const asked = edgeAnswers({ body: { handle: 'anna', status: 'claimed' }, status: 201 })

    await claimHandle('anna')

    expect(asked.map(({ method, url }) => `${method} ${url}`)).toEqual([
      'POST http://edge.test/auth/challenge',
      'POST http://edge.test/names',
    ])
    expect(asked[1].body).toEqual({
      handle: 'anna',
      nonce: '1765000000.challenge',
      publicKey: 'ab'.repeat(32),
      signature: 'cd'.repeat(64),
    })
  })

  it('reads 201 as claimed and 200 as already this key’s', async () => {
    edgeAnswers({ body: { handle: 'anna', status: 'claimed' }, status: 201 })
    await expect(claimHandle('anna')).resolves.toEqual({ handle: 'anna', status: 'claimed' })

    edgeAnswers({ body: { handle: 'anna', status: 'already_yours' }, status: 200 })
    await expect(claimHandle('anna')).resolves.toEqual({ handle: 'anna', status: 'already_yours' })
  })

  it.each(['taken', 'reserved', 'look_alike', 'held_for_skr'] as const)(
    'reads 409 %s as a handle that is not free, for its own words on the screen',
    async (reason) => {
      edgeAnswers({ body: { error: reason, message: '…' }, status: 409 })

      await expect(claimHandle('anna')).resolves.toEqual({ status: reason })
    },
  )

  it('reads 409 key_has_name with the handle this key registered first', async () => {
    edgeAnswers({ body: { error: 'key_has_name', handle: 'anna_k', message: '…' }, status: 409 })

    await expect(claimHandle('anna')).resolves.toEqual({ handle: 'anna_k', status: 'key_has_name' })
  })

  it('reads 400 invalid_handle as a handle the rules refuse, with the rule it breaks', async () => {
    edgeAnswers({ body: { error: 'invalid_handle', message: '…', rule: 'double_underscore' }, status: 400 })

    await expect(claimHandle('an__na')).resolves.toEqual({ rule: 'double_underscore', status: 'invalid' })
  })

  it('reads 503 name_check_unavailable as "try again later": a held name cannot be checked now', async () => {
    edgeAnswers({ body: { error: 'name_check_unavailable', message: '…' }, retryAfter: '60', status: 503 })

    const error = await thrownBy(() => claimHandle('anna'))

    expect(error).toBeInstanceOf(EdgeBusyError)
    expect(error).toMatchObject({ code: 'name_check_unavailable', retryAfterSeconds: 60, status: 503 })
  })

  it('reads 429 rate_limited as "try again later"', async () => {
    edgeAnswers({ body: { error: 'rate_limited', message: '…' }, retryAfter: '30', status: 429 })

    await expect(claimHandle('anna')).rejects.toBeInstanceOf(EdgeBusyError)
  })

  it('reads a 409 it does not know as a plain error', async () => {
    edgeAnswers({ body: { error: 'nonce_used', message: '…' }, status: 409 })

    const error = await thrownBy(() => claimHandle('anna'))

    expect(error).toBeInstanceOf(EdgeError)
    expect(error).not.toBeInstanceOf(EdgeBusyError)
  })

  it('reads no answer at all as "Edge cannot be reached"', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('Network request failed')
    }) as typeof fetch

    await expect(claimHandle('anna')).rejects.toBeInstanceOf(EdgeUnreachableError)
  })
})
