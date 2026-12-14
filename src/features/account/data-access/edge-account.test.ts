import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'
import { createHash } from 'node:crypto'

import {
  bindInbox,
  checkHandle,
  checkInboxOf,
  claimHandle,
  deleteAccountOnEdge,
  EdgeBusyError,
  EdgeError,
  EdgeUnreachableError,
  fetchSeekerIdentity,
  findableOnEdge,
  findName,
  isWalletBoundTo,
  requestSkrChallenge,
  sendFeedback,
  sendReport,
} from './edge-account'

// Hoisted above the imports by Jest: the account client reads the Edge address from the app config,
// and the device key lives in the phone's secure store, which jest has not got.
jest.mock('@/core/config', () => ({ EDGE_URL: 'http://edge.test' }))
jest.mock('@/features/account/data-access/device-key', () => ({
  loadDeviceKey: async () => ({
    publicKeyHex: 'ab'.repeat(32),
    sign: async (text: string) => {
      mockSignedByDevice.push(text)
      return 'cd'.repeat(64)
    },
  }),
}))
const mockSignedByDevice: string[] = []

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

describe('checkHandle: POST /names/check', () => {
  it('sends the handle in the body, never in the address, and nothing about who asks', async () => {
    const asked = edgeAnswers({ body: { available: true, handle: 'anna' }, status: 200 })

    await checkHandle('anna')

    expect(asked).toEqual([{ body: { handle: 'anna' }, method: 'POST', url: 'http://edge.test/names/check' }])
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

  it('requests a device .skr challenge and sends the base64 SIWS proof when claiming a held .skr handle', async () => {
    const challengeBody = {
      chainId: 'solana:mainnet',
      domain: 'lunko.app',
      expirationTime: '2026-12-11T16:10:00.000Z',
      issuedAt: '2026-12-11T16:00:00.000Z',
      nonce: '1797005400' + '11'.repeat(32),
      statement: 'Verify Seeker for @halyna on LUNKO. This is a signature, not a transfer.',
      uri: 'https://lunko.app',
      version: '1',
    }
    const askedChallenge = edgeAnswers({ body: challengeBody, status: 200 })

    await expect(requestSkrChallenge('halyna')).resolves.toEqual(challengeBody)
    expect(askedChallenge).toEqual([
      {
        body: { for: { kind: 'device', publicKey: 'ab'.repeat(32) }, handle: 'halyna' },
        method: 'POST',
        url: 'http://edge.test/seeker/challenge',
      },
    ])

    const askedClaim = edgeAnswers({ body: { handle: 'halyna', status: 'claimed' }, status: 201 })
    const proof = {
      address: '11111111111111111111111111111111',
      signature: new Uint8Array(64).fill(5),
      signedMessage: new TextEncoder().encode('siws-message'),
    }

    await expect(claimHandle('halyna', proof)).resolves.toEqual({ handle: 'halyna', status: 'claimed' })
    expect(askedClaim[1]?.body).toEqual({
      handle: 'halyna',
      nonce: '1765000000.challenge',
      publicKey: 'ab'.repeat(32),
      signature: 'cd'.repeat(64),
      skr: {
        address: '11111111111111111111111111111111',
        message: Buffer.from('siws-message', 'utf8').toString('base64'),
        signature: Buffer.alloc(64, 5).toString('base64'),
      },
    })
  })

  it('reads 403 skr_not_owner as a calm status when the wallet does not own the .skr name', async () => {
    edgeAnswers({ body: { error: 'skr_not_owner', message: 'this wallet does not own the .skr name' }, status: 403 })

    await expect(
      claimHandle('halyna', {
        address: '11111111111111111111111111111111',
        signature: new Uint8Array(64).fill(1),
        signedMessage: new TextEncoder().encode('siws'),
      }),
    ).resolves.toEqual({ status: 'skr_not_owner' })
  })
})

const INBOX = '0123456789abcdef'.repeat(4)

describe('bindInbox: POST /inbox/bind', () => {
  const identitySigner = async (text: string) => {
    signedByIdentity.push(text)
    return new Uint8Array([0x0a, 0xff, 0x1b])
  }
  let signedByIdentity: string[] = []

  afterEach(() => {
    signedByIdentity = []
  })

  it('has the device key and the identity key sign one text with the fresh nonce', async () => {
    const asked = edgeAnswers({
      body: { boundAt: '2026-12-08T10:00:00.000Z', handle: 'anna', inboxId: INBOX },
      status: 200,
    })

    await expect(bindInbox('anna', INBOX, identitySigner)).resolves.toEqual({
      boundAt: '2026-12-08T10:00:00.000Z',
      status: 'bound',
    })

    expect(signedByIdentity).toEqual([
      `LUNKO inbox bind v1
handle: anna
inbox: ${INBOX}
nonce: 1765000000.challenge`,
    ])
    expect(asked[1]).toEqual({
      body: {
        identitySignature: '0aff1b',
        inboxId: INBOX,
        nonce: '1765000000.challenge',
        publicKey: 'ab'.repeat(32),
        signature: 'cd'.repeat(64),
      },
      method: 'POST',
      url: 'http://edge.test/inbox/bind',
    })
  })

  it.each([
    [404, 'not_found'],
    [405, 'method_not_allowed'],
  ])('reads %i %s as an Edge without the route yet', async (status, error) => {
    edgeAnswers({ body: { error, message: '…' }, status })

    await expect(bindInbox('anna', INBOX, identitySigner)).resolves.toEqual({ status: 'unsupported' })
  })

  it('refuses an inbox Edge does not accept', async () => {
    edgeAnswers({ body: { error: 'inbox_not_yours', message: '…' }, status: 400 })

    await expect(bindInbox('anna', INBOX, identitySigner)).rejects.toMatchObject({
      code: 'inbox_not_yours',
      status: 400,
    })
  })
})

describe('checkInboxOf: POST /names/inbox', () => {
  // Each test starts past the kept challenge of the one before.
  let now = Date.UTC(2026, 11, 8, 10)
  beforeEach(() => {
    now += 600_000
    jest.spyOn(Date, 'now').mockImplementation(() => now)
    mockSignedByDevice.length = 0
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('signs the question with the device key and sends the name and the inbox in the body, never in the path', async () => {
    const asked = edgeAnswers({ body: { bound: true, handle: 'anna' }, status: 200 })

    await expect(checkInboxOf(' @Anna ', INBOX)).resolves.toBe('bound')

    expect(asked).toEqual([
      { body: undefined, method: 'POST', url: 'http://edge.test/auth/challenge' },
      {
        body: {
          handle: 'anna',
          inboxId: INBOX,
          nonce: '1765000000.challenge',
          publicKey: 'ab'.repeat(32),
          signature: 'cd'.repeat(64),
        },
        method: 'POST',
        url: 'http://edge.test/names/inbox',
      },
    ])
    expect(mockSignedByDevice).toEqual([
      `LUNKO inbox check v1\nhandle: anna\ninbox: ${INBOX}\nnonce: 1765000000.challenge`,
    ])
  })

  it('asks Edge for one challenge for the checks of 90 s, then a fresh one', async () => {
    const asked = edgeAnswers({ body: { bound: true, handle: 'anna' }, status: 200 })
    const challenges = () => asked.filter((call) => call.url.endsWith('/auth/challenge')).length

    await checkInboxOf('anna', INBOX)
    now += 89_000
    await checkInboxOf('boris', INBOX)
    expect(challenges()).toBe(1)

    now += 2_000
    await checkInboxOf('anna', INBOX)
    expect(challenges()).toBe(2)
  })

  it('takes a fresh challenge once when Edge says the kept one expired', async () => {
    let checks = 0
    const asked = edgeAnswers({ body: { bound: true, handle: 'anna' }, status: 200 })
    const answering = globalThis.fetch
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      if (url.endsWith('/inbox') && checks++ === 0) {
        asked.push({ body: JSON.parse(String(init.body)), method: init.method, url })
        return { headers: { get: () => null }, json: async () => ({ error: 'expired_nonce' }), ok: false, status: 401 }
      }
      return answering(url, init)
    }) as typeof fetch

    await expect(checkInboxOf('anna', INBOX)).resolves.toBe('bound')

    expect(asked.map((call) => call.url.replace('http://edge.test', ''))).toEqual([
      '/auth/challenge',
      '/names/inbox',
      '/auth/challenge',
      '/names/inbox',
    ])
  })

  it('reads "no" as not bound', async () => {
    edgeAnswers({ body: { bound: false, handle: 'anna' }, status: 200 })

    await expect(checkInboxOf('anna', INBOX)).resolves.toBe('not_bound')
  })

  it('reads a name that cannot exist as not bound', async () => {
    edgeAnswers({ body: { error: 'invalid_handle', message: '…', rule: 'length' }, status: 400 })

    await expect(checkInboxOf('ann', INBOX)).resolves.toBe('not_bound')
  })

  it('reads an Edge without the route as "cannot tell yet"', async () => {
    edgeAnswers({ body: { error: 'not_found', message: 'no such route' }, status: 404 })

    await expect(checkInboxOf('anna', INBOX)).resolves.toBe('unsupported')
  })

  it('reads 429 as "try again later", not as "no"', async () => {
    edgeAnswers({ body: { error: 'rate_limited', message: '…' }, retryAfter: '30', status: 429 })

    await expect(checkInboxOf('anna', INBOX)).rejects.toBeInstanceOf(EdgeBusyError)
  })
})

describe('name lookups keep the name and the address out of the request address', () => {
  it('fetchSeekerIdentity: POST /names/seeker with the handle in the body', async () => {
    const asked = edgeAnswers({
      body: { checkedAt: '2026-12-08T12:00:00Z', handle: 'anna', seeker: true, skr: 'anna.skr' },
      status: 200,
    })

    await expect(fetchSeekerIdentity('anna')).resolves.toEqual({
      checkedAt: '2026-12-08T12:00:00Z',
      seeker: true,
      skr: 'anna.skr',
    })
    expect(asked).toEqual([{ body: { handle: 'anna' }, method: 'POST', url: 'http://edge.test/names/seeker' }])
  })

  it('isWalletBoundTo: POST /names/wallet with the handle and the address in the body', async () => {
    const address = 'So11111111111111111111111111111111111111112'
    const asked = edgeAnswers({ body: { bound: true, handle: 'anna' }, status: 200 })

    await expect(isWalletBoundTo('anna', address)).resolves.toBe(true)
    expect(asked).toEqual([{ body: { address, handle: 'anna' }, method: 'POST', url: 'http://edge.test/names/wallet' }])
  })

  it('isWalletBoundTo: an answer without "bound" is a refusal, not a no', async () => {
    edgeAnswers({ body: { error: 'invalid_address' }, status: 400 })

    await expect(isWalletBoundTo('anna', 'not-an-address')).rejects.toBeInstanceOf(EdgeError)
  })
})

describe('deleteAccountOnEdge: POST /account/delete', () => {
  it('signs the deletion of the @name with the device key, over a fresh challenge', async () => {
    mockSignedByDevice.length = 0
    const asked = edgeAnswers({ body: { deleted: true }, status: 200 })

    await deleteAccountOnEdge('anna_k')

    expect(asked.map((call) => call.url)).toEqual([
      'http://edge.test/auth/challenge',
      'http://edge.test/account/delete',
    ])
    expect(asked[1].body).toEqual({
      handle: 'anna_k',
      nonce: '1765000000.challenge',
      publicKey: 'ab'.repeat(32),
      signature: 'cd'.repeat(64),
    })
    expect(mockSignedByDevice).toEqual(['LUNKO account delete v1\nhandle: anna_k\nnonce: 1765000000.challenge'])
  })

  it('throws when Edge did not delete the account, so the phone keeps everything', async () => {
    edgeAnswers({ body: { error: 'not_your_name' }, status: 409 })

    await expect(deleteAccountOnEdge('anna_k')).rejects.toMatchObject({ code: 'not_your_name', status: 409 })
  })
})

describe('findableOnEdge: POST /names/findable', () => {
  it('signs on, off or a read over a fresh challenge, and sends the switch only when the person set it', async () => {
    mockSignedByDevice.length = 0
    const asked = edgeAnswers({ body: { findable: true }, status: 200 })

    expect(await findableOnEdge(true)).toBe(true)
    expect(await findableOnEdge(false)).toBe(true)
    expect(await findableOnEdge()).toBe(true)

    expect(mockSignedByDevice).toEqual([
      'LUNKO findable v1\nfindable: on\nnonce: 1765000000.challenge',
      'LUNKO findable v1\nfindable: off\nnonce: 1765000000.challenge',
      'LUNKO findable v1\nfindable: read\nnonce: 1765000000.challenge',
    ])
    const sent = asked.filter((call) => call.url === 'http://edge.test/names/findable').map((call) => call.body)
    expect(sent.map((body) => (body as { findable?: boolean }).findable)).toEqual([true, false, undefined])
  })

  it('throws when Edge did not answer with the state, so the switch goes back', async () => {
    edgeAnswers({ body: { error: 'no_name' }, status: 403 })
    await expect(findableOnEdge(true)).rejects.toMatchObject({ code: 'no_name', status: 403 })
    edgeAnswers({ body: {}, status: 200 })
    await expect(findableOnEdge(true)).rejects.toBeInstanceOf(EdgeError)
  })
})

describe('findName: POST /names/find', () => {
  const INBOX = '0123456789abcdef'.repeat(4)

  it('signs the name as Edge reads it and sends it in the body only', async () => {
    mockSignedByDevice.length = 0
    const asked = edgeAnswers({ body: { handle: 'anna_k', inboxId: INBOX }, status: 200 })

    expect(await findName(' @Anna_K ')).toEqual({ handle: 'anna_k', inboxId: INBOX, status: 'found' })

    expect(asked[1].url).toBe('http://edge.test/names/find')
    expect(asked[1].body).toEqual({
      handle: 'anna_k',
      nonce: '1765000000.challenge',
      publicKey: 'ab'.repeat(32),
      signature: 'cd'.repeat(64),
    })
    expect(mockSignedByDevice).toEqual(['LUNKO name find v1\nhandle: anna_k\nnonce: 1765000000.challenge'])
  })

  it('reads every "nobody" as not found, an inbox that is not one too', async () => {
    edgeAnswers({ body: { handle: 'anna_k', inboxId: null }, status: 200 })
    expect(await findName('anna_k')).toEqual({ handle: 'anna_k', status: 'not_found' })
    edgeAnswers({ body: { handle: 'anna_k', inboxId: 'not an inbox' }, status: 200 })
    expect(await findName('anna_k')).toEqual({ handle: 'anna_k', status: 'not_found' })
  })

  it('tells the account’s day from a network’s, and a minute from a day', async () => {
    edgeAnswers({ body: { error: 'rate_limited' }, retryAfter: '41000', status: 429 })
    expect(await findName('anna_k')).toEqual({ status: 'limited' })
    edgeAnswers({ body: { error: 'network_limited' }, retryAfter: '41000', status: 429 })
    expect(await findName('anna_k')).toEqual({ status: 'network_limited' })
    // Past its minute an account waits a minute at most: that is "try again", not the day's limit.
    edgeAnswers({ body: { error: 'rate_limited' }, retryAfter: '37', status: 429 })
    const error = await thrownBy(() => findName('anna_k'))
    expect(error).toBeInstanceOf(EdgeBusyError)
  })

  it('throws a refusal and an Edge it cannot reach, for the screen to word', async () => {
    edgeAnswers({ body: { error: 'no_name' }, status: 403 })
    await expect(findName('anna_k')).rejects.toMatchObject({ code: 'no_name', status: 403 })
    globalThis.fetch = (async () => {
      throw new TypeError('Network request failed')
    }) as typeof fetch
    await expect(findName('anna_k')).rejects.toBeInstanceOf(EdgeUnreachableError)
  })
})

describe('sendReport: POST /reports', () => {
  const inbox = 'ef'.repeat(32)
  const report = JSON.stringify({ conversationId: 'cd'.repeat(16), inboxId: inbox, messages: [], reason: 'spam', v: 1 })

  it('sends the report text as built and signs its SHA-256', async () => {
    mockSignedByDevice.length = 0
    const asked = edgeAnswers({ body: { received: true }, status: 201 })

    await expect(sendReport(report, inbox)).resolves.toBe('received')

    expect(asked[1]).toMatchObject({ body: { report }, method: 'POST', url: 'http://edge.test/reports' })
    const digest = createHash('sha256').update(report, 'utf8').digest('hex')
    expect(mockSignedByDevice).toEqual([
      `LUNKO report v1\ninbox: ${inbox}\nsha256: ${digest}\nnonce: 1765000000.challenge`,
    ])
  })

  it('reads 429 as "too many reports today", and 503 as "too many from everyone, later"', async () => {
    edgeAnswers({ body: { error: 'rate_limited' }, retryAfter: '3600', status: 429 })
    await expect(sendReport(report, inbox)).rejects.toBeInstanceOf(EdgeBusyError)

    edgeAnswers({ body: { error: 'reports_busy' }, retryAfter: '600', status: 503 })
    await expect(sendReport(report, inbox)).rejects.toBeInstanceOf(EdgeBusyError)
  })

  it('reads "already reported today" as a report Edge has, so a lost answer sent again is not an error', async () => {
    edgeAnswers({ body: { error: 'already_reported' }, retryAfter: '80000', status: 409 })

    await expect(sendReport(report, inbox)).resolves.toBe('already_reported')
  })

  it('throws for any other refusal, a spent challenge too', async () => {
    edgeAnswers({ body: { error: 'nonce_used' }, status: 409 })

    await expect(sendReport(report, inbox)).rejects.toMatchObject({ code: 'nonce_used', status: 409 })
  })
})

describe('sendFeedback: POST /feedback', () => {
  const feedback = JSON.stringify({
    device: { app: '0.1.0 (1)', language: 'uk', model: 'Solana Seeker', os: 'Android 15' },
    images: ['/9j/AA=='],
    kind: 'idea',
    reply: false,
    text: 'Dark mode for the QR',
    v: 1,
  })

  it('sends the feedback text as built and signs its SHA-256', async () => {
    mockSignedByDevice.length = 0
    const asked = edgeAnswers({ body: { received: true }, status: 201 })

    await expect(sendFeedback(feedback)).resolves.toBeUndefined()

    expect(asked[1]).toMatchObject({ body: { feedback }, method: 'POST', url: 'http://edge.test/feedback' })
    // Only the text, the key and its signature: no @name, no wallet, nothing the person did not see.
    expect(Object.keys(asked[1]?.body as object).sort()).toEqual(['feedback', 'nonce', 'publicKey', 'signature'])
    const digest = createHash('sha256').update(feedback, 'utf8').digest('hex')
    expect(mockSignedByDevice).toEqual([`LUNKO feedback v1\nsha256: ${digest}\nnonce: 1765000000.challenge`])
  })

  it('reads "too much today" and "the team cannot be reached now" as try-again-later', async () => {
    edgeAnswers({ body: { error: 'rate_limited' }, retryAfter: '50400', status: 429 })
    await expect(sendFeedback(feedback)).rejects.toMatchObject({ code: 'rate_limited', retryAfterSeconds: 50400 })

    edgeAnswers({ body: { error: 'feedback_unavailable' }, retryAfter: '60', status: 503 })
    await expect(sendFeedback(feedback)).rejects.toBeInstanceOf(EdgeBusyError)

    edgeAnswers({ body: { error: 'feedback_off' }, status: 503 })
    await expect(sendFeedback(feedback)).rejects.toBeInstanceOf(EdgeBusyError)
  })

  it('throws for any other refusal: a key without a @name, a spent challenge', async () => {
    edgeAnswers({ body: { error: 'no_name' }, status: 403 })
    await expect(sendFeedback(feedback)).rejects.toMatchObject({ code: 'no_name', status: 403 })

    edgeAnswers({ body: { error: 'nonce_used' }, status: 409 })
    await expect(sendFeedback(feedback)).rejects.toMatchObject({ code: 'nonce_used', status: 409 })
  })
})
