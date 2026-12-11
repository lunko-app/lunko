// Mia's health (health.ts): what GET /health says, how her funds are read, and that the server
// answers nothing but /health.

import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, describe, it } from 'node:test'

import { fundsWatch, healthAnswer, serveHealth } from '../health.ts'

describe('the answer', () => {
  it('is 200 while her stream is open and 503 while it is not', () => {
    assert.deepEqual(healthAnswer({ funds: 'ok', realMoney: true, streaming: true }), {
      body: { funds: 'ok', realMoney: 'on', status: 'ok' },
      code: 200,
    })
    assert.deepEqual(healthAnswer({ funds: 'ok', realMoney: true, streaming: false }), {
      body: { funds: 'ok', realMoney: 'on', status: 'down' },
      code: 503,
    })
  })

  it('says nothing of funds while real money is off', () => {
    assert.deepEqual(healthAnswer({ funds: 'unknown', realMoney: false, streaming: true }).body, {
      realMoney: 'off',
      status: 'ok',
    })
  })

  it('names low funds without a number: the sign to top up', () => {
    const { body, code } = healthAnswer({ funds: 'low', realMoney: true, streaming: true })
    assert.equal(code, 200)
    assert.equal(body.funds, 'low')
    assert.deepEqual(Object.keys(body).sort(), ['funds', 'realMoney', 'status'])
  })
})

describe('her funds', () => {
  it('are unknown until the first read, then its answer, and unknown again after a failed one', async () => {
    let answer: Promise<'ok' | 'low'> = Promise.resolve('low')
    const watch = fundsWatch(() => answer)
    assert.equal(watch.current(), 'unknown')
    await watch.refresh()
    assert.equal(watch.current(), 'low')
    answer = Promise.reject(new Error('Lunko Edge RPC: HTTP 502'))
    await watch.refresh()
    assert.equal(watch.current(), 'unknown')
  })

  it('are read once at a time', async () => {
    let reads = 0
    let release: (value: 'ok') => void = () => undefined
    const watch = fundsWatch(() => {
      reads += 1
      return new Promise((resolve) => {
        release = resolve
      })
    })
    const first = watch.refresh()
    const second = watch.refresh()
    release('ok')
    await Promise.all([first, second])
    assert.equal(reads, 1)
    assert.equal(watch.current(), 'ok')
    const third = watch.refresh()
    release('ok')
    await third
    assert.equal(reads, 2, 'and again once the read is over')
  })
})

describe('the server', () => {
  const servers: Server[] = []
  after(() => {
    for (const server of servers) server.close()
  })

  async function start(code = 200) {
    const lines: string[] = []
    const server = serveHealth(
      0,
      () => ({ body: { realMoney: 'on', status: code === 200 ? 'ok' : 'down', funds: 'ok' }, code }),
      (line) => lines.push(line),
    )
    servers.push(server)
    await once(server, 'listening')
    return { base: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, lines }
  }

  it('answers GET /health with the answer, never cached', async () => {
    const { base } = await start()
    const response = await fetch(`${base}/health`)
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
    assert.match(String(response.headers.get('content-type')), /^application\/json/)
    assert.deepEqual(await response.json(), { funds: 'ok', realMoney: 'on', status: 'ok' })
    assert.equal((await fetch(`${base}/health?from=uptime`)).status, 200)
  })

  it('answers 503 while she is down, and HEAD without a body', async () => {
    const { base } = await start(503)
    assert.equal((await fetch(`${base}/health`)).status, 503)
    const head = await fetch(`${base}/health`, { method: 'HEAD' })
    assert.equal(head.status, 503)
    assert.equal(await head.text(), '')
  })

  it('answers nothing else', async () => {
    const { base } = await start()
    for (const path of ['/', '/health/', '/healthz', '/HEALTH', '/requests.jsonl']) {
      const response = await fetch(`${base}${path}`)
      assert.equal(response.status, 404, path)
      assert.equal(await response.text(), '')
    }
    assert.equal((await fetch(`${base}/health`, { body: '{}', method: 'POST' })).status, 404)
  })

  it('logs a port it cannot take, and Mia goes on without it', async () => {
    const taken = createServer()
    servers.push(taken)
    taken.listen(0, '0.0.0.0')
    await once(taken, 'listening')
    const lines: string[] = []
    const server = serveHealth(
      (taken.address() as AddressInfo).port,
      () => ({ body: { realMoney: 'off', status: 'ok' }, code: 200 }),
      (line) => lines.push(line),
    )
    await once(server, 'error')
    assert.deepEqual(lines, ['Health check off: EADDRINUSE'])
  })
})
