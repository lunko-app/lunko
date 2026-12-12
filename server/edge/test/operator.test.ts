// The operator panel (README «Operator panel»): wallet sign-in, sessions, the figures of the stores in
// memory, the names list and the traffic read through Edge from a fake of the provider's API.

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { MemoryInboxStore } from '../src/inboxes.ts'
import { MemoryNameStore } from '../src/names.ts'
import { ADMIN_SESSION_TTL_MS, createAdminSession, TRAFFIC_CACHE_MS } from '../src/operator.ts'
import {
  MemoryReservationStore,
  newCard,
  newCode,
  RESERVATION_TERM_MS,
  type NewReservation,
  type Reservation,
} from '../src/reservations.ts'
import { ADMIN_STATEMENT, signInMessageText, type WalletChallenge } from '../src/siws.ts'
import { MemoryWalletStore } from '../src/wallets.ts'
import { MAINNET, newKeys, signWith, type Keys } from './fake-mainnet.ts'
import { healthReport, REPORT_ENV } from './health-report.ts'

const SECRET = randomBytes(32).toString('base64url')
const TOKEN = `vcp_${randomBytes(24).toString('hex')}`
const PROJECT = 'prj_Op3rat0rPanelTest'
const TEAM = 'team_Op3rat0rPanelTest'
const TRAFFIC_ENV = {
  VERCEL_ANALYTICS_TOKEN: TOKEN,
  VERCEL_ANALYTICS_PROJECT_ID: PROJECT,
  VERCEL_ANALYTICS_TEAM_ID: TEAM,
}
const START = Date.parse('2026-12-08T10:00:00Z')

const admin = newKeys()
const stranger = newKeys()

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()

const noNetwork = (async () => {
  throw new Error('no network in this test')
}) as typeof fetch

async function startEdge(env: Record<string, string>, fetchImpl: typeof fetch = noNetwork) {
  const clock = { now: START }
  const now = () => clock.now
  const names = new MemoryNameStore(now)
  const reservations = new MemoryReservationStore(names, now)
  const wallets = new MemoryWalletStore(now)
  const inboxes = new MemoryInboxStore(now)
  const logs: string[] = []
  const config = loadConfig({
    RATE_LIMIT_PER_MINUTE: '1000',
    RPC_MAINNET_URL: MAINNET,
    AUTH_CHALLENGE_SECRET: SECRET,
    ...REPORT_ENV,
    ...env,
  })
  const app = createEdgeApp(config, {
    fetchImpl,
    log: (line) => logs.push(line),
    now,
    names,
    reservations,
    wallets,
    inboxes,
  })
  const server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, {
      body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'content-type': 'application/json', ...headers },
      method: 'POST',
    })
  return {
    base,
    clock,
    logs,
    names,
    reservations,
    wallets,
    inboxes,
    post,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

type Edge = Awaited<ReturnType<typeof startEdge>>

/** The SIWS text for `signer` over a fresh operator challenge, as a wallet would send it. */
async function signedIn(
  edge: Edge,
  signer: Keys,
  text = (challenge: WalletChallenge) => signInMessageText(challenge, signer.address),
) {
  const challenge = (await json(await edge.post('/admin/challenge', {}))) as WalletChallenge
  const message = Buffer.from(text(challenge), 'utf8')
  return {
    challenge,
    body: {
      wallet: {
        address: signer.address,
        message: message.toString('base64'),
        signature: signWith(signer, message.toString('utf8')).toString('base64'),
      },
    },
  }
}

async function sessionOf(edge: Edge, signer: Keys = admin): Promise<string> {
  const response = await edge.post('/admin/session', (await signedIn(edge, signer)).body)
  assert.equal(response.status, 200)
  return (await json(response)).token as string
}

const subject = (prefix: 'k1' | 'n1') => `${prefix}_${randomBytes(24).toString('base64url')}`

describe('Lunko Edge · operator panel: switch and configuration', () => {
  it('answers 404 on every /admin path, its preflight too, while ADMIN_WALLETS names no wallet', async () => {
    const off: Record<string, string>[] = [{}, { ADMIN_WALLETS: ' , ' }, TRAFFIC_ENV]
    for (const env of off) {
      const edge = await startEdge(env)
      try {
        for (const path of [
          '/admin/challenge',
          '/admin/session',
          '/admin/overview',
          '/admin/names',
          '/admin/traffic',
        ]) {
          const response = await edge.post(path, {})
          assert.equal(response.status, 404, path)
          assert.equal((await json(response)).error, 'not_found')
          const preflight = await fetch(`${edge.base}${path}`, {
            headers: { 'access-control-request-method': 'POST', origin: 'https://lunko.app' },
            method: 'OPTIONS',
          })
          assert.equal(preflight.status, 404, `${path} preflight`)
        }
        assert.deepEqual((await healthReport(edge.base)).admin, { on: false, traffic: false })
      } finally {
        await edge.close()
      }
    }
  })

  it('stops the start on a wallet that is not an address or on part of the traffic trio, never echoing a value', () => {
    const notWallets = ['not-a-wallet', '1'.repeat(31), 'z'.repeat(44), `${admin.address},0OIl`]
    for (const value of notWallets) {
      assert.throws(
        () => loadConfig({ ADMIN_WALLETS: value }),
        (error: Error) =>
          error.message.startsWith('ADMIN_WALLETS') && !error.message.includes(value.split(',').pop() ?? value),
        value,
      )
    }
    for (const part of [
      { VERCEL_ANALYTICS_TOKEN: TOKEN },
      { VERCEL_ANALYTICS_PROJECT_ID: PROJECT, VERCEL_ANALYTICS_TEAM_ID: TEAM },
      { VERCEL_ANALYTICS_TOKEN: TOKEN, VERCEL_ANALYTICS_TEAM_ID: TEAM },
    ]) {
      assert.throws(
        () => loadConfig(part),
        (error: Error) => /all three or none/.test(error.message) && !error.message.includes(TOKEN),
      )
    }
    const badToken = 'not a token, with spaces'
    assert.throws(
      () => loadConfig({ ...TRAFFIC_ENV, VERCEL_ANALYTICS_TOKEN: badToken }),
      (error: Error) => error.message.startsWith('VERCEL_ANALYTICS_TOKEN') && !error.message.includes(badToken),
    )
    assert.throws(
      () => loadConfig({ ...TRAFFIC_ENV, VERCEL_ANALYTICS_PROJECT_ID: 'lunko-site' }),
      /VERCEL_ANALYTICS_PROJECT_ID/,
    )
    assert.throws(() => loadConfig({ ...TRAFFIC_ENV, VERCEL_ANALYTICS_TEAM_ID: 'my-team' }), /VERCEL_ANALYTICS_TEAM_ID/)

    const config = loadConfig({ ADMIN_WALLETS: ` ${admin.address} , ${stranger.address} `, ...TRAFFIC_ENV })
    assert.deepEqual([...config.admin.wallets], [admin.address, stranger.address])
    assert.deepEqual(config.admin.traffic, { token: TOKEN, projectId: PROJECT, teamId: TEAM })
    assert.equal(loadConfig({}).admin.traffic, null)
  })
})

describe('Lunko Edge · operator panel: sign-in and sessions', () => {
  it('signs a listed wallet in and refuses any other, whose nonce is spent all the same', async () => {
    const edge = await startEdge({ ADMIN_WALLETS: admin.address })
    try {
      const { challenge } = await signedIn(edge, admin)
      assert.equal(challenge.statement, ADMIN_STATEMENT)
      assert.equal(challenge.statement, 'Sign in to the LUNKO operator panel. This is a signature, not a transfer.')
      assert.equal(challenge.uri, 'https://lunko.app/admin/')
      assert.equal(challenge.domain, 'lunko.app')
      assert.equal(challenge.chainId, 'solana:mainnet')
      assert.equal(Date.parse(challenge.expirationTime) - Date.parse(challenge.issuedAt), 600_000)

      const outsider = await signedIn(edge, stranger)
      const refused = await edge.post('/admin/session', outsider.body)
      assert.equal(refused.status, 403)
      assert.equal((await json(refused)).error, 'not_admin')
      const again = await edge.post('/admin/session', outsider.body)
      assert.equal(again.status, 409, 'the refused sign-in spent its nonce')
      assert.equal((await json(again)).error, 'nonce_used')

      const mine = await signedIn(edge, admin)
      const accepted = await edge.post('/admin/session', mine.body)
      assert.equal(accepted.status, 200)
      assert.equal(accepted.headers.get('cache-control'), 'no-store')
      const session = await json(accepted)
      assert.deepEqual(Object.keys(session).sort(), ['expiresAt', 'token'])
      assert.equal(session.expiresAt, new Date(START + ADMIN_SESSION_TTL_MS).toISOString())
      assert.equal((await edge.post('/admin/session', mine.body)).status, 409, 'a sign-in works once')
    } finally {
      await edge.close()
    }
  })

  it('takes only the operator sign-in text, signed by its wallet, within its ten minutes', async () => {
    const edge = await startEdge({ ADMIN_WALLETS: admin.address })
    try {
      // A wallet-binding challenge is another purpose: its nonce does not open the panel.
      const bind = (await json(await edge.post('/wallet/challenge', {}))) as WalletChallenge
      const bindText = Buffer.from(signInMessageText(bind, admin.address), 'utf8')
      const crossed = await edge.post('/admin/session', {
        wallet: {
          address: admin.address,
          message: bindText.toString('base64'),
          signature: signWith(admin, bindText.toString('utf8')).toString('base64'),
        },
      })
      assert.equal(crossed.status, 401)
      assert.equal((await json(crossed)).error, 'invalid_nonce')

      const edited = await signedIn(edge, admin, (challenge) =>
        signInMessageText({ ...challenge, statement: 'Sign in to LUNKO.' }, admin.address),
      )
      const editedAnswer = await edge.post('/admin/session', edited.body)
      assert.equal(editedAnswer.status, 401)
      assert.equal((await json(editedAnswer)).error, 'invalid_sign_in')

      const forged = await signedIn(edge, admin)
      const otherSignature = signWith(stranger, Buffer.from(forged.body.wallet.message, 'base64').toString('utf8'))
      const forgedAnswer = await edge.post('/admin/session', {
        wallet: { ...forged.body.wallet, signature: otherSignature.toString('base64') },
      })
      assert.equal(forgedAnswer.status, 401)
      assert.equal((await json(forgedAnswer)).error, 'invalid_signature')

      const late = await signedIn(edge, admin)
      edge.clock.now += 600_001
      const lateAnswer = await edge.post('/admin/session', late.body)
      assert.equal(lateAnswer.status, 401)
      assert.equal((await json(lateAnswer)).error, 'expired_nonce')

      const tooLarge = await edge.post('/admin/session', { wallet: late.body.wallet, padding: 'x'.repeat(4200) })
      assert.equal(tooLarge.status, 413)
      assert.equal((await json(tooLarge)).error, 'payload_too_large')
    } finally {
      await edge.close()
    }
  })

  it('refuses a session that is missing, malformed, forged, expired, or whose wallet left the list', async () => {
    const edge = await startEdge({ ADMIN_WALLETS: admin.address })
    // Another instance with the same secret, whose list no longer has the wallet.
    const after = await startEdge({ ADMIN_WALLETS: stranger.address })
    try {
      const token = await sessionOf(edge)
      assert.equal((await edge.post('/admin/overview', { token })).status, 200)
      const refusal = async (body: unknown, on: Edge = edge) => {
        const response = await on.post('/admin/overview', body)
        assert.equal(response.headers.get('cache-control'), 'no-store')
        return { status: response.status, error: (await json(response)).error }
      }
      assert.deepEqual(await refusal({}), { status: 401, error: 'invalid_session' })
      assert.deepEqual(await refusal({ token: 'abc' }), { status: 401, error: 'invalid_session' })
      assert.deepEqual(await refusal({ token: 42 }), { status: 401, error: 'invalid_session' })
      const [expires, wallet, mac = ''] = token.split('.')
      const flipped = `${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`
      assert.deepEqual(await refusal({ token: `${expires}.${wallet}.${flipped}` }), {
        status: 401,
        error: 'invalid_session',
      })
      assert.deepEqual(await refusal({ token: `${Number(expires) + 3600}.${wallet}.${mac}` }), {
        status: 401,
        error: 'invalid_session',
      })
      const otherSecret = createAdminSession(randomBytes(32), admin.address, START).token
      assert.deepEqual(await refusal({ token: otherSecret }), { status: 401, error: 'invalid_session' })
      // A real session of a wallet that is not, or no longer, on the list.
      assert.deepEqual(await refusal({ token }, after), { status: 403, error: 'not_admin' })
      const strangers = createAdminSession(Buffer.from(SECRET, 'base64url'), stranger.address, START).token
      assert.deepEqual(await refusal({ token: strangers }), { status: 403, error: 'not_admin' })

      edge.clock.now = START + ADMIN_SESSION_TTL_MS
      assert.equal((await edge.post('/admin/overview', { token })).status, 200, 'still valid at its last second')
      edge.clock.now = START + ADMIN_SESSION_TTL_MS + 1000
      assert.deepEqual(await refusal({ token }), { status: 401, error: 'expired_session' })
    } finally {
      await edge.close()
      await after.close()
    }
  })

  it('keeps CORS, logs route templates only and shows nothing of the panel on /health', async () => {
    const edge = await startEdge({ ADMIN_WALLETS: admin.address, ...TRAFFIC_ENV })
    try {
      const preflight = await fetch(`${edge.base}/admin/overview`, {
        headers: { 'access-control-request-method': 'POST', origin: 'https://lunko.app' },
        method: 'OPTIONS',
      })
      assert.equal(preflight.status, 204)
      assert.equal(preflight.headers.get('access-control-allow-origin'), 'https://lunko.app')
      assert.equal(preflight.headers.get('access-control-allow-methods'), 'POST')
      const foreign = await fetch(`${edge.base}/admin/overview`, {
        headers: { 'access-control-request-method': 'POST', origin: 'https://evil.example' },
        method: 'OPTIONS',
      })
      assert.equal(foreign.status, 403)

      const token = await sessionOf(edge)
      const answer = await edge.post('/admin/overview', { token }, { origin: 'https://lunko.app' })
      assert.equal(answer.headers.get('access-control-allow-origin'), 'https://lunko.app')
      const health = JSON.stringify(await healthReport(edge.base))
      assert.deepEqual(JSON.parse(health).admin, { on: true, traffic: true })
      for (const secret of [admin.address, TOKEN, PROJECT, TEAM])
        assert.ok(!health.includes(secret), 'health keeps the panel to itself')
      assert.ok(edge.logs.length > 0)
      for (const line of edge.logs) {
        assert.match(
          line,
          /^(POST|OPTIONS|GET) (\/admin\/(challenge|session|overview|names|traffic)|\/health) \d{3} \d+ms$/,
        )
        for (const secret of [admin.address, token, TOKEN]) assert.ok(!line.includes(secret))
      }
    } finally {
      await edge.close()
    }
  })
})

/** Seeds the stores: what each figure and each name below is expected from. */
async function seed(edge: Edge) {
  const at = (iso: string) => {
    edge.clock.now = Date.parse(iso)
  }
  const reserve = async (handle: string, extra: Partial<NewReservation> = {}): Promise<Reservation> => {
    const result = await edge.reservations.create({
      handle,
      subject: subject('n1'),
      keyKind: 'key',
      color: 'iris',
      card: newCard(),
      referrer: null,
      network: null,
      passkey: null,
      ...extra,
    })
    assert.equal(result.status, 'created')
    return (result as { reservation: Reservation }).reservation
  }
  at('2026-10-01T12:00:00Z')
  const alpha = await reserve('alpha_old')
  at('2026-11-20T12:00:00Z')
  const bravo = await reserve('bravo', { color: 'lime' })
  const charlie = subject('k1')
  assert.equal((await edge.names.claim('charlie_app', charlie)).status, 'claimed')
  at('2026-12-04T12:00:00Z')
  const delta = await reserve('delta', { referrer: bravo.card, network: 'c'.repeat(64) })
  at('2026-12-08T09:00:00Z')
  const echo = await reserve('echo', { referrer: bravo.card, network: 'd'.repeat(64), color: 'coral' })
  const foxtrot = await reserve('foxtrot', { color: 'sun' })
  const token = randomBytes(32).toString('hex')
  assert.equal(
    (await edge.reservations.verifySeeker({ subject: echo.subject, tokenHashes: [token], codeHash: null })).status,
    'verified',
  )
  const link = newCode()
  const chat = 777_000_111
  await edge.reservations.addCode({
    codeHash: link.codeHash,
    watch: link.watch,
    kind: 'telegram',
    handle: 'foxtrot',
    subject: foxtrot.subject,
    expiresAt: edge.clock.now + 60_000,
    locale: 'uk',
  })
  assert.equal(
    await edge.reservations.telegramStart({ codeHash: link.codeHash, chatId: chat, consent: 'one-wave-message-v1' }),
    'connected',
  )
  // Delta moves to the app with its number; alpha is deleted and leaves nothing behind.
  const device = subject('k1')
  assert.equal((await edge.reservations.transfer({ subject: delta.subject, device })).status, 'transferred')
  assert.equal(await edge.reservations.delete(alpha.subject), true)
  const wallet = newKeys().address
  const mint = newKeys().address
  await edge.wallets.bind(device, wallet)
  assert.equal(await edge.wallets.showBadge(device, mint), 'shown')
  await edge.wallets.bind(charlie, newKeys().address)
  const inbox = randomBytes(32).toString('hex')
  assert.equal((await edge.inboxes.bind(device, inbox)).status, 'bound')
  at('2026-12-08T09:30:00Z')
  await edge.reservations.sweep({ openWave: 1, termMs: RESERVATION_TERM_MS, limit: 100 })
  at('2026-12-08T10:00:00Z')
  const secrets = [
    ...[alpha, bravo, echo, foxtrot, delta].flatMap((reservation) => [reservation.subject, reservation.card]),
    charlie,
    device,
    wallet,
    mint,
    inbox,
    token,
    String(chat),
    'c'.repeat(64),
    'd'.repeat(64),
  ]
  return { alpha, bravo, delta, echo, foxtrot, secrets }
}

describe('Lunko Edge · operator panel: figures and names in memory', () => {
  it('counts what the stores hold: reservations, founders, waves, names, inboxes, wallets, by day', async () => {
    const edge = await startEdge({ ADMIN_WALLETS: admin.address, RESERVATIONS: 'on', OPEN_WAVE: '1' })
    try {
      await seed(edge)
      const token = await sessionOf(edge)
      const answer = await edge.post('/admin/overview', { token })
      assert.equal(answer.status, 200)
      assert.equal(answer.headers.get('cache-control'), 'no-store')
      const overview = await json(answer)
      const days = overview.daily as { day: string; reservations: number; appNames: number }[]
      assert.equal(days.length, 30)
      assert.equal(days[0]?.day, '2026-11-09')
      assert.equal(days[29]?.day, '2026-12-08')
      assert.deepEqual(
        days.filter((day) => day.reservations > 0 || day.appNames > 0),
        [
          { day: '2026-11-20', reservations: 1, appNames: 1 },
          { day: '2026-12-04', reservations: 1, appNames: 0 },
          { day: '2026-12-08', reservations: 2, appNames: 0 },
        ],
      )
      delete overview.daily
      assert.deepEqual(overview, {
        asOf: '2026-12-08T10:00:00.000Z',
        switches: { reservations: 'on', openWave: 1 },
        waves: [{ wave: 1, openedAt: '2026-12-08T09:30:00.000Z' }],
        reservations: {
          active: 3,
          today: 2,
          last7d: 3,
          founders: 4,
          highestNumber: 5,
          byWave: { 1: 1, 2: 1, 3: 1 },
          seekerVerified: 1,
          telegramWaiting: 1,
          invitesCounted: 2,
          movedToApp: 1,
        },
        names: { total: 5, app: 2 },
        inboxes: 1,
        walletsLinked: 2,
      })
    } finally {
      await edge.close()
    }
  })

  it('lists names newest first, by the start of a name and page by page, with nothing private in them', async () => {
    const edge = await startEdge({ ADMIN_WALLETS: admin.address })
    try {
      const seeded = await seed(edge)
      const token = await sessionOf(edge)
      const pages: unknown[] = []
      const page = async (body: Record<string, unknown>) => {
        const response = await edge.post('/admin/names', { token, ...body })
        assert.equal(response.status, 200)
        const text = await response.text()
        pages.push(text)
        return JSON.parse(text)
      }
      const first = await page({ limit: 2 })
      assert.equal(first.total, 5)
      assert.deepEqual(first.items, [
        {
          handle: 'foxtrot',
          number: seeded.foxtrot.memberNo,
          color: 'sun',
          createdAt: '2026-12-08T09:00:00.000Z',
          status: 'reserved',
          wave: 3,
          invites: 0,
          telegram: true,
          seeker: false,
        },
        {
          handle: 'echo',
          number: seeded.echo.memberNo,
          color: 'coral',
          createdAt: '2026-12-08T09:00:00.000Z',
          status: 'reserved',
          wave: 1,
          invites: 0,
          telegram: false,
          seeker: true,
        },
      ])
      assert.equal(typeof first.next, 'string')
      const second = await page({ limit: 2, cursor: first.next })
      assert.deepEqual(second.items, [
        {
          handle: 'delta',
          number: seeded.delta.memberNo,
          color: null,
          createdAt: '2026-12-04T12:00:00.000Z',
          status: 'app',
          wave: null,
          invites: null,
          telegram: false,
          seeker: true,
        },
        {
          handle: 'charlie_app',
          number: null,
          color: null,
          createdAt: '2026-11-20T12:00:00.000Z',
          status: 'app',
          wave: null,
          invites: null,
          telegram: false,
          seeker: false,
        },
      ])
      const third = await page({ limit: 2, cursor: second.next })
      assert.deepEqual(
        third.items.map((item: { handle: string; number: number; wave: number; invites: number }) => [
          item.handle,
          item.number,
          item.wave,
          item.invites,
        ]),
        [['bravo', seeded.bravo.memberNo, 2, 2]],
      )
      assert.equal(third.next, null)
      assert.equal((await page({})).items.length, 5, 'fifty by default')

      const found = await page({ q: '@DE' })
      assert.deepEqual([found.total, found.items.map((item: { handle: string }) => item.handle)], [1, ['delta']])
      assert.deepEqual((await page({ q: 'zzz' })).items, [])
      assert.equal((await page({ q: 'c', limit: 1 })).total, 1)

      for (const text of pages as string[]) {
        for (const secret of seeded.secrets)
          assert.ok(!text.includes(secret), 'no key, subject, card, chat, address, hash or inbox')
        assert.doesNotMatch(text, /[knp]1_/)
        for (const item of JSON.parse(text).items) {
          assert.deepEqual(Object.keys(item).sort(), [
            'color',
            'createdAt',
            'handle',
            'invites',
            'number',
            'seeker',
            'status',
            'telegram',
            'wave',
          ])
        }
      }

      const refusal = async (body: Record<string, unknown>) => {
        const response = await edge.post('/admin/names', { token, ...body })
        return [response.status, (await json(response)).error]
      }
      assert.deepEqual(await refusal({ q: 'bad-name' }), [400, 'invalid_query'])
      assert.deepEqual(await refusal({ q: 'a'.repeat(21) }), [400, 'invalid_query'])
      assert.deepEqual(await refusal({ q: 7 }), [400, 'invalid_query'])
      assert.deepEqual(await refusal({ limit: 0 }), [400, 'invalid_limit'])
      assert.deepEqual(await refusal({ limit: 201 }), [400, 'invalid_limit'])
      assert.deepEqual(await refusal({ limit: '5' }), [400, 'invalid_limit'])
      assert.deepEqual(await refusal({ cursor: 'not a cursor' }), [400, 'invalid_cursor'])
      const impossible = Buffer.from('2026-02-30T00:00:00.000000Z|bravo').toString('base64url')
      assert.deepEqual(await refusal({ cursor: impossible }), [400, 'invalid_cursor'])
    } finally {
      await edge.close()
    }
  })
})

/** A fake of the provider's Web Analytics API: UTM and events as the plan has them, or a failure. */
function fakeAnalytics(options: { utm?: boolean; events?: boolean; cards?: boolean; fail?: number | 'timeout' } = {}) {
  const calls: URL[] = []
  const authorizations: string[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
    calls.push(url)
    authorizations.push(new Headers(init?.headers).get('authorization') ?? '')
    if (options.fail === 'timeout') throw new DOMException('the operation timed out', 'TimeoutError')
    const route = url.pathname.replace('/v1/query/web-analytics/', '')
    const by = url.searchParams.get('by') ?? ''
    if (options.fail && route === 'visits/count') {
      return Response.json({ error: { message: `bad token ${TOKEN}` } }, { status: options.fail })
    }
    if (by === 'utmSource' || by === 'utmCampaign') {
      if (!options.utm) return Response.json({ error: { code: 'payment_required' } }, { status: 402 })
      return Response.json({ data: [{ [by]: by === 'utmSource' ? 'tiktok' : 'launch', visitors: 5, pageviews: 9 }] })
    }
    if (route === 'events/aggregate') {
      if (options.events === false) return Response.json({ error: { code: 'payment_required' } }, { status: 402 })
      return Response.json({ data: [{ eventName: 'Reserve', count: 3, visitors: 2 }] })
    }
    if (route === 'visits/count') return Response.json({ data: { visitors: 42, pageviews: 120 } })
    if (by === 'requestPath' && options.cards) {
      return Response.json({
        data: [
          { requestPath: '/uk/', visitors: 6, pageviews: 8 },
          { requestPath: '/c/Ab3dE9xY/', visitors: 4, pageviews: 5 },
          { requestPath: '/', visitors: 3, pageviews: 4 },
          { requestPath: '/c/Zz9yY8xX', visitors: 2, pageviews: 4 },
          { requestPath: '/c/', visitors: 1, pageviews: 1 },
        ],
      })
    }
    if (by === 'day') {
      return Response.json({
        data: [
          { timestamp: '2026-12-06T00:00:00.000Z', visitors: 10, pageviews: 30 },
          { timestamp: '2026-12-08T00:00:00Z', visitors: 4, pageviews: 7 },
        ],
      })
    }
    return Response.json({ data: [{ [by]: `top-${by}`, visitors: 3, pageviews: 6 }] })
  }) as typeof fetch
  return { fetchImpl, calls, authorizations }
}

describe('Lunko Edge · operator panel: traffic', () => {
  it('reads the allow-listed sections with the token, a minute in cache; UTM outside the plan is null', async () => {
    const provider = fakeAnalytics()
    const edge = await startEdge({ ADMIN_WALLETS: admin.address, ...TRAFFIC_ENV }, provider.fetchImpl)
    try {
      const token = await sessionOf(edge)
      const response = await edge.post('/admin/traffic', { token, days: 7 })
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      const text = await response.text()
      for (const secret of [TOKEN, PROJECT, TEAM])
        assert.ok(!text.includes(secret), 'the answer keeps the provider access to Edge')
      const traffic = JSON.parse(text)
      assert.deepEqual(traffic.daily, [
        { day: '2026-12-02', visitors: 0, pageviews: 0 },
        { day: '2026-12-03', visitors: 0, pageviews: 0 },
        { day: '2026-12-04', visitors: 0, pageviews: 0 },
        { day: '2026-12-05', visitors: 0, pageviews: 0 },
        { day: '2026-12-06', visitors: 10, pageviews: 30 },
        { day: '2026-12-07', visitors: 0, pageviews: 0 },
        { day: '2026-12-08', visitors: 4, pageviews: 7 },
      ])
      delete traffic.daily
      const top = (by: string) => [{ value: `top-${by}`, visitors: 3, pageviews: 6 }]
      assert.deepEqual(traffic, {
        days: 7,
        since: '2026-12-02T00:00:00.000Z',
        until: '2026-12-09T00:00:00.000Z',
        asOf: '2026-12-08T10:00:00.000Z',
        totals: { visitors: 42, pageviews: 120 },
        referrers: top('referrerHostname'),
        countries: top('country'),
        devices: top('deviceType'),
        pages: top('requestPath'),
        events: [{ name: 'Reserve', count: 3, visitors: 2 }],
        eventsAvailable: true,
        utm: null,
        utmAvailable: false,
      })

      const allowed: Record<string, string[]> = {
        '/v1/query/web-analytics/visits/count': [''],
        '/v1/query/web-analytics/visits/aggregate': [
          'day',
          'referrerHostname',
          'country',
          'deviceType',
          'requestPath',
          'utmSource',
          'utmCampaign',
        ],
        '/v1/query/web-analytics/events/aggregate': ['eventName'],
      }
      assert.equal(provider.calls.length, 9)
      for (const url of provider.calls) {
        assert.equal(url.origin, 'https://api.vercel.com')
        assert.ok(
          allowed[url.pathname]?.includes(url.searchParams.get('by') ?? ''),
          `${url.pathname}?by=${url.searchParams.get('by')}`,
        )
        assert.equal(url.searchParams.get('projectId'), PROJECT)
        assert.equal(url.searchParams.get('teamId'), TEAM)
        assert.equal(url.searchParams.get('since'), '2026-12-02T00:00:00.000Z')
        assert.equal(url.searchParams.get('until'), '2026-12-09T00:00:00.000Z')
      }
      assert.deepEqual([...new Set(provider.authorizations)], [`Bearer ${TOKEN}`])

      assert.equal((await edge.post('/admin/traffic', { token, days: 7 })).status, 200)
      assert.equal(provider.calls.length, 9, 'the same days within a minute come from the cache')
      const month = await json(await edge.post('/admin/traffic', { token, days: 30 }))
      assert.equal(month.daily.length, 30)
      assert.equal(provider.calls.length, 18)
      edge.clock.now += TRAFFIC_CACHE_MS + 1000
      const fresh = await json(await edge.post('/admin/traffic', { token, days: 7 }))
      assert.equal(provider.calls.length, 27, 'after a minute it asks again')
      assert.equal(fresh.asOf, new Date(edge.clock.now).toISOString())

      for (const days of [2, '7', null, 365]) {
        const refused = await edge.post('/admin/traffic', { token, days })
        assert.equal(refused.status, 400)
        assert.equal((await json(refused)).error, 'invalid_days')
      }
      for (const line of edge.logs) assert.ok(!line.includes(TOKEN), 'no log line holds the token')
    } finally {
      await edge.close()
    }
  })

  it('shows UTM when the plan has it and no events when it does not', async () => {
    const provider = fakeAnalytics({ utm: true, events: false })
    const edge = await startEdge({ ADMIN_WALLETS: admin.address, ...TRAFFIC_ENV }, provider.fetchImpl)
    try {
      const traffic = await json(await edge.post('/admin/traffic', { token: await sessionOf(edge), days: 1 }))
      assert.deepEqual(traffic.daily, [{ day: '2026-12-08', visitors: 4, pageviews: 7 }])
      assert.deepEqual(traffic.utm, {
        sources: [{ value: 'tiktok', visitors: 5, pageviews: 9 }],
        campaigns: [{ value: 'launch', visitors: 5, pageviews: 9 }],
      })
      assert.equal(traffic.utmAvailable, true)
      assert.equal(traffic.events, null)
      assert.equal(traffic.eventsAvailable, false)
    } finally {
      await edge.close()
    }
  })

  it('shows every card page as one row, so no card code leaves Edge', async () => {
    const provider = fakeAnalytics({ cards: true })
    const edge = await startEdge({ ADMIN_WALLETS: admin.address, ...TRAFFIC_ENV }, provider.fetchImpl)
    try {
      const response = await edge.post('/admin/traffic', { token: await sessionOf(edge), days: 1 })
      const text = await response.text()
      for (const code of ['Ab3dE9xY', 'Zz9yY8xX']) assert.ok(!text.includes(code), 'a card code stays on Edge')
      assert.deepEqual(JSON.parse(text).pages, [
        { value: '/c/…', visitors: 6, pageviews: 9 },
        { value: '/uk/', visitors: 6, pageviews: 8 },
        { value: '/', visitors: 3, pageviews: 4 },
        { value: '/c/', visitors: 1, pageviews: 1 },
      ])
    } finally {
      await edge.close()
    }
  })

  it('answers 502 when the provider fails or is late, 503 without access, never with the token', async () => {
    for (const fail of [401, 500, 'timeout'] as const) {
      const provider = fakeAnalytics({ fail })
      const edge = await startEdge({ ADMIN_WALLETS: admin.address, ...TRAFFIC_ENV }, provider.fetchImpl)
      try {
        const response = await edge.post('/admin/traffic', { token: await sessionOf(edge), days: 7 })
        assert.equal(response.status, 502, String(fail))
        const text = await response.text()
        assert.equal(JSON.parse(text).error, 'traffic_unavailable')
        for (const secret of [TOKEN, PROJECT, TEAM, 'vercel', 'bad token']) assert.ok(!text.includes(secret))
        assert.ok(edge.logs.includes(`traffic upstream ${fail}`), edge.logs.join('\n'))
        for (const line of edge.logs) assert.ok(!line.includes(TOKEN))
      } finally {
        await edge.close()
      }
    }

    const edge = await startEdge({ ADMIN_WALLETS: admin.address })
    try {
      const token = await sessionOf(edge)
      const response = await edge.post('/admin/traffic', { token, days: 7 })
      assert.equal(response.status, 503)
      assert.equal((await json(response)).error, 'traffic_not_configured')
      assert.equal((await edge.post('/admin/traffic', { days: 7 })).status, 401, 'the session comes first')
      assert.deepEqual((await healthReport(edge.base)).admin, { on: true, traffic: false })
    } finally {
      await edge.close()
    }
  })
})
