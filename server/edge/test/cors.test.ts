import assert from 'node:assert/strict'
import { after, before, describe, it } from 'node:test'

import { loadConfig } from '../src/config.ts'
import { getJson, startEdge, type Edge } from './fake-providers.ts'

// The site calls Edge from a browser: only its own origins may read the answers.

const preflight = (edge: Edge, path: string, origin: string | null, method = 'POST') =>
  fetch(`${edge.base}${path}`, {
    method: 'OPTIONS',
    headers: {
      ...(origin ? { origin } : {}),
      'access-control-request-method': method,
      'access-control-request-headers': 'content-type',
    },
  })

describe('Lunko Edge · browser origins', () => {
  let edge: Edge

  before(async () => {
    edge = await startEdge()
  })
  after(() => edge.server.close())

  it('answers a preflight from the site with the methods of that route', async () => {
    const names = await preflight(edge, '/names', 'https://lunko.app')
    assert.equal(names.status, 204)
    assert.equal(names.headers.get('access-control-allow-origin'), 'https://lunko.app')
    assert.equal(names.headers.get('access-control-allow-methods'), 'POST')
    assert.equal(names.headers.get('access-control-allow-headers'), 'content-type')
    assert.equal(names.headers.get('access-control-max-age'), '600')
    assert.match(names.headers.get('vary') ?? '', /origin/i)
    const list = await preflight(edge, '/market/list', 'http://127.0.0.1:4180', 'GET')
    assert.equal(list.status, 204)
    assert.equal(list.headers.get('access-control-allow-origin'), 'http://127.0.0.1:4180')
    assert.equal(list.headers.get('access-control-allow-methods'), 'GET')
    assert.ok(edge.logs.some((line) => line.startsWith('OPTIONS /names 204')))
  })

  it('refuses a preflight from any other origin, or with none', async () => {
    for (const origin of ['https://evil.example', 'https://lunko.app.evil.example', 'http://lunko.app', null]) {
      const response = await preflight(edge, '/names', origin)
      assert.equal(response.status, 403, String(origin))
      assert.equal(((await response.json()) as { error: string }).error, 'origin_not_allowed')
      assert.equal(response.headers.get('access-control-allow-origin'), null)
    }
    assert.equal((await preflight(edge, '/no-such-route', 'https://lunko.app')).status, 404)
  })

  it('marks answers and errors for allowed origins only', async () => {
    const allowed = await fetch(`${edge.base}/health`, { headers: { origin: 'http://localhost:5180' } })
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'http://localhost:5180')
    assert.equal(allowed.headers.get('access-control-expose-headers'), 'retry-after')
    const other = await fetch(`${edge.base}/health`, { headers: { origin: 'https://evil.example' } })
    assert.equal(other.status, 200)
    assert.equal(other.headers.get('access-control-allow-origin'), null)
    const app = await fetch(`${edge.base}/health`)
    assert.equal(app.headers.get('access-control-allow-origin'), null)
    const error = await fetch(`${edge.base}/no-such-route`, { headers: { origin: 'https://lunko.app' } })
    assert.equal(error.status, 404)
    assert.equal(error.headers.get('access-control-allow-origin'), 'https://lunko.app')
  })

  it('takes its origins from CORS_ORIGINS, origins only', () => {
    const config = loadConfig({ CORS_ORIGINS: 'https://staging.lunko.app, http://127.0.0.1:4180' })
    assert.deepEqual([...config.cors.origins], ['https://staging.lunko.app', 'http://127.0.0.1:4180'])
    assert.ok(loadConfig({}).cors.origins.has('https://lunko.app'))
    for (const value of ['https://lunko.app/', 'lunko.app', 'https://lunko.app/path']) {
      assert.throws(() => loadConfig({ CORS_ORIGINS: value }), /CORS_ORIGINS/, value)
    }
  })
})

describe('Lunko Edge · request limit', () => {
  it('says when to try again, and the site can read it', async () => {
    const edge = await startEdge({ RATE_LIMIT_PER_MINUTE: '2' })
    try {
      await getJson(edge, '/health')
      await getJson(edge, '/health')
      const limited = await fetch(`${edge.base}/health`, { headers: { origin: 'https://lunko.app' } })
      assert.equal(limited.status, 429)
      assert.equal(((await limited.json()) as { error: string }).error, 'rate_limited')
      const retry = Number(limited.headers.get('retry-after'))
      assert.ok(retry >= 1 && retry <= 60, String(retry))
      assert.equal(limited.headers.get('access-control-allow-origin'), 'https://lunko.app')
      edge.advance(61_000)
      assert.equal((await getJson(edge, '/health')).status, 200)
    } finally {
      edge.server.close()
    }
  })
})
