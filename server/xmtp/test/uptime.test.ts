// The uptime check (server/uptime/check.mjs) against Mia's own health answers (health.ts) and an
// Edge that answers exactly { status, version }: with real money on, only funds 'ok' passes. The
// check runs as it does on its timer, against servers on 127.0.0.1.

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import { createServer as createHttp2Server, type Http2Server } from 'node:http2'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'

import { healthAnswer } from '../health.ts'

const CHECK = join(import.meta.dirname, '..', '..', 'uptime', 'check.mjs')

/** Mia's answer for the case named in the path; Edge's at /edge. */
const CASES: Record<string, () => { code: number; body: unknown }> = {
  off: () => healthAnswer({ funds: 'unknown', realMoney: false, streaming: true }),
  ok: () => healthAnswer({ funds: 'ok', realMoney: true, streaming: true }),
  low: () => healthAnswer({ funds: 'low', realMoney: true, streaming: true }),
  unknown: () => healthAnswer({ funds: 'unknown', realMoney: true, streaming: true }),
  silent: () => ({ body: { realMoney: 'on', status: 'ok' }, code: 200 }),
  odd: () => ({ body: { funds: 'ok', realMoney: 'maybe', status: 'ok' }, code: 200 }),
  down: () => healthAnswer({ funds: 'ok', realMoney: true, streaming: false }),
}

/** Edge's watcher, as GET /health/upstream answers it: when it last ran, minutes ago (null: unknown). */
let watcherRanMinutesAgo: number | null = 3

let web: Server
let grpc: Http2Server
let base = ''
let messaging = ''

before(async () => {
  web = createServer((request, response) => {
    const path = (request.url ?? '').slice(1)
    const checkedAt =
      watcherRanMinutesAgo === null ? null : new Date(Date.now() - watcherRanMinutesAgo * 60_000).toISOString()
    const answer =
      path === 'edge'
        ? { body: { status: 'ok', version: '1.2.3' }, code: 200 }
        : path === 'health/upstream'
          ? { body: { checkedAt, status: checkedAt ? 'ok' : 'unknown' }, code: 200 }
          : (CASES[path] ?? (() => null))()
    if (!answer) return void response.writeHead(404).end()
    response.writeHead(answer.code, { 'content-type': 'application/json' }).end(JSON.stringify(answer.body))
  })
  web.listen(0, '127.0.0.1')
  await once(web, 'listening')
  base = `http://127.0.0.1:${(web.address() as AddressInfo).port}`
  // grpc.health.v1.Health/Check answering SERVING, as the messaging server does.
  grpc = createHttp2Server()
  grpc.on('stream', (stream) => {
    stream.on('data', () => {})
    stream.on('end', () => {
      stream.respond({ ':status': 200, 'content-type': 'application/grpc' }, { waitForTrailers: true })
      stream.on('wantTrailers', () => stream.sendTrailers({ 'grpc-status': '0' }))
      stream.end(Buffer.from([0, 0, 0, 0, 2, 0x08, 0x01]))
    })
  })
  grpc.listen(0, '127.0.0.1')
  await once(grpc, 'listening')
  messaging = `http://127.0.0.1:${(grpc.address() as AddressInfo).port}`
})

after(() => {
  web.close()
  grpc.close()
})

/** One run of the check: what it printed, and how its process ended. */
interface Run {
  code: number
  lines: string[]
  /** How the process ended, for a failure message: exit code, signal and the start of its error output. */
  ended: string
}

/**
 * Runs the check against Mia's answer `name`; its lines and exit code. The check prints its lines before it
 * ends, every time: a run that printed nothing never got that far (on a loaded Windows machine a new
 * process sometimes cannot start, 0xC0000142), so it is tried once more, and a second such run fails the
 * test with how both ended.
 */
async function check(name: string): Promise<Run> {
  const first = await runCheck(name)
  if (first.lines.join('') !== '') return first
  const second = await runCheck(name)
  if (second.lines.join('') !== '') return second
  assert.fail(`the check printed nothing, twice: ${first.ended}; then ${second.ended}`)
}

function runCheck(name: string): Promise<Run> {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    EDGE_HEALTH_URLS: `${base}/edge`,
    MESSAGING_URL: messaging,
    MIA_HEALTH_URL: `${base}/${name}`,
    UPTIME_PAUSE_MS: '0',
    UPTIME_TRIES: '1',
  }
  delete env.GITHUB_STEP_SUMMARY
  return new Promise((resolve) => {
    execFile(process.execPath, [CHECK], { env, timeout: 30_000 }, (error, stdout, stderr) => {
      const code = error ? Number((error as { code?: unknown }).code ?? 1) : 0
      const signal = (error as { signal?: unknown } | null)?.signal ?? null
      const ended = `exit code ${code}, signal ${String(signal)}, error output ${JSON.stringify(stderr.slice(0, 300))}`
      resolve({ code, ended, lines: stdout.trim().split('\n') })
    })
  })
}

const miaLine = (lines: string[]) => lines.find((line) => line.includes(' Mia — ')) ?? ''

describe('the uptime check', () => {
  it('needs nothing from Edge but status and version', async () => {
    const { code, lines } = await check('off')
    assert.ok(
      lines.some((line) => /^✓ Lunko Edge \(127\.0\.0\.1:\d+\) — version 1\.2\.3 · \d+ ms$/.test(line)),
      lines.join('\n'),
    )
    assert.ok(
      lines.some((line) => line.startsWith('✓ Messaging server — serving')),
      lines.join('\n'),
    )
    assert.match(miaLine(lines), /^✓ Mia — real money off · \d+ ms$/)
    assert.equal(code, 0)
  })

  it("fails while Edge's watcher has not run lately, or its state is unknown", async () => {
    try {
      watcherRanMinutesAgo = 45
      const stale = await check('off')
      assert.ok(
        stale.lines.some((line) =>
          /^✗ Edge providers \(127\.0\.0\.1:\d+\) — the watcher last ran 45 min ago/.test(line),
        ),
        stale.lines.join('\n'),
      )
      assert.equal(stale.code, 1)
      watcherRanMinutesAgo = null
      const unknown = await check('off')
      assert.ok(
        unknown.lines.some((line) => line.includes('state unknown')),
        unknown.lines.join('\n'),
      )
      assert.equal(unknown.code, 1)
    } finally {
      watcherRanMinutesAgo = 3
    }
  })

  it('passes Mia with real money on only while her funds are ok', async () => {
    const { code, lines } = await check('ok')
    assert.match(miaLine(lines), /^✓ Mia — real money on, funds ok · \d+ ms$/)
    assert.equal(code, 0)
  })

  it('fails with a clear line when real money is on and her funds are anything but ok', async () => {
    const expected: Record<string, string> = {
      low: '✗ Mia — her wallet needs a top-up: SOL for refund fees, and a little USDC to open her account (1 try)',
      unknown: '✗ Mia — real money is on, but her wallet could not be read (funds unknown) (1 try)',
      silent: '✗ Mia — real money is on, but her health answer does not say how her funds are (1 try)',
      odd: '✗ Mia — her health answer does not say whether real money is on (1 try)',
      down: '✗ Mia — her message stream is closed (1 try)',
    }
    for (const [name, line] of Object.entries(expected)) {
      const { code, lines } = await check(name)
      assert.equal(miaLine(lines), line, name)
      assert.equal(code, 1, name)
    }
  })
})
