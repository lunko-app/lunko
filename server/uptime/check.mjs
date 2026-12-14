// Uptime check of LUNKO's servers: Lunko Edge, the messaging server and Mia. Run by
// .github/workflows/uptime.yml; a failed run is the alarm, since GitHub mails a failed scheduled run to
// whoever last changed its schedule. GitHub starts scheduled runs late or drops them under load, so this
// is the second line: Edge's own watcher runs on Vercel's scheduler and tells the operator's chat when a
// provider fails (server/edge/src/probe.ts). This check is for the case where Edge itself is down, and it
// also fails when the watcher found a provider failing or stopped running. No keys: it reads public
// health answers only.
//
//   node server/uptime/check.mjs
//
// Targets, each overridable from the environment:
//   EDGE_HEALTH_URLS  Lunko Edge's /health, one or more, space-separated; each must answer, and its
//                     /health/upstream must say the watcher ran in the last WATCH_STALE_MIN minutes (30)
//                     and found every provider working (an Edge older than WATCHER_SINCE passes it)
//   MESSAGING_URL     the messaging server, asked with the standard gRPC health check
//   MIA_HEALTH_URL    Mia's /health (server/xmtp/health.ts); set it empty to leave her out
// A target gets UPTIME_TRIES tries (3), UPTIME_PAUSE_MS apart (20 s), before it counts as down.

import { appendFileSync } from 'node:fs'
import { connect } from 'node:http2'

const EDGE = (process.env.EDGE_HEALTH_URLS ?? 'https://lunko-edge.vercel.app/health').split(/\s+/).filter(Boolean)
const MESSAGING = process.env.MESSAGING_URL ?? 'https://lunko-xmtp.fly.dev'
const MIA = process.env.MIA_HEALTH_URL ?? 'https://lunko-mia.fly.dev/health'
const TRIES = Number(process.env.UPTIME_TRIES ?? 3)
const PAUSE_MS = Number(process.env.UPTIME_PAUSE_MS ?? 20_000)
const TIMEOUT_MS = 15_000
const WATCH_STALE_MIN = Number(process.env.WATCH_STALE_MIN ?? 30)
/** The first Edge version with the watcher: from it on, /health/upstream must answer. */
const WATCHER_SINCE = '0.3.13'

/** A failure in a few plain words: the cause of a failed fetch, or a timeout. */
function reason(error) {
  if (error?.name === 'TimeoutError') return `no answer in ${TIMEOUT_MS / 1000} s`
  return String(error?.cause?.code ?? error?.code ?? error?.message ?? error)
}

async function getJson(url) {
  const response = await fetch(url, {
    headers: { 'cache-control': 'no-cache' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  const body = await response.json().catch(() => null)
  return { body, status: response.status }
}

/** Whether version `a` (major.minor.patch) comes before `b`; false when either cannot be read. */
function before(a, b) {
  const parse = (value) => (/^\d+\.\d+\.\d+$/.test(String(value)) ? String(value).split('.').map(Number) : null)
  const x = parse(a)
  const y = parse(b)
  if (x === null || y === null) return false
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] < y[i]
  return false
}

/** Edge's public /health is `{ status, version }`: nothing else is read from it. */
async function edge(url) {
  const { body, status } = await getJson(url)
  if (status !== 200 || body?.status !== 'ok') throw new Error(`HTTP ${status}, status ${JSON.stringify(body?.status)}`)
  return `version ${typeof body.version === 'string' ? body.version : 'unknown'}`
}

/**
 * Edge's watcher, from its public, coarse answer `{ status, checkedAt }`: which provider fails, and why,
 * is in the operator's chat. A 404 passes only for an Edge whose /health names a version before the
 * watcher's.
 */
async function watcher(healthUrl) {
  const { body, status } = await getJson(new URL('/health/upstream', healthUrl).toString())
  if (status === 404) {
    const version = (await getJson(healthUrl)).body?.version
    if (before(version, WATCHER_SINCE)) return `no watcher on version ${version}`
    throw new Error(`no watcher answer (HTTP 404) from version ${JSON.stringify(version ?? null)}`)
  }
  if (status !== 200) throw new Error(`HTTP ${status}`)
  const at = typeof body?.checkedAt === 'string' ? Date.parse(body.checkedAt) : Number.NaN
  if (!Number.isFinite(at)) {
    throw new Error('state unknown: the watcher has not run in the past day, or cannot read its store')
  }
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000))
  if (minutes > WATCH_STALE_MIN) throw new Error(`the watcher last ran ${minutes} min ago`)
  if (body.status === 'failing') throw new Error('a provider is failing: the operator chat names it')
  if (body.status !== 'ok') throw new Error(`watcher status ${JSON.stringify(body.status)}`)
  return `every provider works · checked ${minutes} min ago`
}

/** grpc.health.v1.Health/Check with an empty request; the answer must be one frame saying SERVING. */
function messaging(base) {
  return new Promise((resolve, reject) => {
    const session = connect(base)
    const timer = setTimeout(() => fail(Object.assign(new Error('timeout'), { name: 'TimeoutError' })), TIMEOUT_MS)
    function fail(error) {
      clearTimeout(timer)
      session.destroy()
      reject(error)
    }
    session.on('error', fail)
    const stream = session.request({
      ':method': 'POST',
      ':path': '/grpc.health.v1.Health/Check',
      'content-type': 'application/grpc',
      te: 'trailers',
    })
    const chunks = []
    let status = 0
    let grpcStatus
    stream.on('response', (headers) => {
      status = Number(headers[':status'])
      grpcStatus = headers['grpc-status'] ?? grpcStatus
    })
    stream.on('trailers', (trailers) => {
      grpcStatus = trailers['grpc-status'] ?? grpcStatus
    })
    stream.on('data', (chunk) => chunks.push(chunk))
    stream.on('error', fail)
    stream.on('end', () => {
      clearTimeout(timer)
      session.close()
      const body = Buffer.concat(chunks)
      if (status !== 200) return reject(new Error(`HTTP ${status}`))
      if (String(grpcStatus) !== '0') return reject(new Error(`gRPC status ${grpcStatus ?? 'missing'}`))
      // Flag 0, a 4-byte length, then HealthCheckResponse { status: SERVING } = field 1, value 1.
      const serving =
        body.length === 7 && body[0] === 0 && body.readUInt32BE(1) === 2 && body[5] === 0x08 && body[6] === 0x01
      return serving ? resolve('serving') : reject(new Error('not serving'))
    })
    stream.end(Buffer.alloc(5))
  })
}

/** With real money on, only `funds: 'ok'` passes: 'low', 'unknown' or no word at all is a failure. */
async function mia(url) {
  const { body, status } = await getJson(url)
  if (status === 503) throw new Error('her message stream is closed')
  if (status !== 200 || body?.status !== 'ok') throw new Error(`HTTP ${status}`)
  if (body.realMoney === 'off') return 'real money off'
  if (body.realMoney !== 'on') throw new Error('her health answer does not say whether real money is on')
  if (body.funds === 'ok') return 'real money on, funds ok'
  if (body.funds === 'low')
    throw new Error('her wallet needs a top-up: SOL for refund fees, and a little USDC to open her account')
  if (body.funds === 'unknown') throw new Error('real money is on, but her wallet could not be read (funds unknown)')
  throw new Error('real money is on, but her health answer does not say how her funds are')
}

const checks = [
  ...EDGE.map((url) => ({ name: `Lunko Edge (${new URL(url).host})`, run: () => edge(url) })),
  ...EDGE.map((url) => ({
    name: `Edge providers (${new URL(url).host})`,
    run: () => watcher(url),
  })),
  { name: 'Messaging server', run: () => messaging(MESSAGING) },
  ...(MIA ? [{ name: 'Mia', run: () => mia(MIA) }] : []),
]

async function attempt(check) {
  let last = ''
  for (let tried = 1; tried <= TRIES; tried += 1) {
    const startedAt = Date.now()
    try {
      return { line: `${await check.run()} · ${Date.now() - startedAt} ms`, ok: true }
    } catch (error) {
      last = reason(error)
    }
    if (tried < TRIES) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS))
  }
  return { line: `${last} (${TRIES} ${TRIES === 1 ? 'try' : 'tries'})`, ok: false }
}

const results = await Promise.all(checks.map(async (check) => ({ name: check.name, ...(await attempt(check)) })))
const lines = results.map((result) => `${result.ok ? '✓' : '✗'} ${result.name} — ${result.line}`)
console.log(lines.join('\n'))
if (process.env.GITHUB_STEP_SUMMARY) {
  const at = new Date().toISOString().slice(0, 16).replace('T', ' ')
  appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `### Uptime, ${at} UTC\n\n${lines.map((line) => `- ${line}`).join('\n')}\n`,
  )
}
process.exitCode = results.every((result) => result.ok) ? 0 : 1
