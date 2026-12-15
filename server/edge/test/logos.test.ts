import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { loadConfig } from '../src/config.ts'
import { fetchLogo, LOGO_MAX_BYTES, logoSource, sniffLogo } from '../src/logos.ts'

// A token logo reaches the phone through Edge: only from the market's image hosts, never by a redirect, never
// larger than a small file, and typed by its own first bytes.

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13])
const LOGO_URL = 'https://coin-images.coingecko.com/coins/images/4128/large/solana.png'

function answering(body: Uint8Array | string, init: ResponseInit = {}) {
  const seen: { url: string; init: RequestInit | undefined }[] = []
  const fetchImpl = (async (url: string | URL | Request, request?: RequestInit) => {
    seen.push({ url: String(url), init: request })
    return new Response(body, init)
  }) as typeof fetch
  return { fetchImpl, seen }
}

describe('Lunko Edge · token logos', () => {
  it('fetches only https addresses on the market image hosts', () => {
    assert.equal(logoSource(LOGO_URL).hostname, 'coin-images.coingecko.com')
    assert.equal(logoSource('https://assets.geckoterminal.com/abc/logo.png').hostname, 'assets.geckoterminal.com')
    for (const refused of [
      null,
      '',
      'http://coin-images.coingecko.com/a.png',
      'https://evil.example/a.png',
      'https://coin-images.coingecko.com.evil.example/a.png',
      'https://user@coin-images.coingecko.com/a.png',
      'https://coin-images.coingecko.com:8443/a.png',
      'not an address',
      `https://coin-images.coingecko.com/${'a'.repeat(600)}`,
    ]) {
      assert.throws(() => logoSource(refused), { code: 'invalid_query', status: 400 }, String(refused))
    }
  })

  it('reads the type from the first bytes: pictures only, never an SVG or a page', () => {
    assert.equal(sniffLogo(PNG), 'image/png')
    assert.equal(sniffLogo(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg')
    assert.equal(sniffLogo(new TextEncoder().encode('GIF89a')), 'image/gif')
    assert.equal(sniffLogo(new TextEncoder().encode('RIFF\u0000\u0000\u0000\u0000WEBPVP8 ')), 'image/webp')
    assert.equal(sniffLogo(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')), null)
    assert.equal(sniffLogo(new TextEncoder().encode('<!doctype html>')), null)
  })

  it('never follows a redirect, refuses a large file and a file that is not a picture', async () => {
    const ok = answering(PNG, { headers: { 'content-type': 'text/html' } })
    const logo = await fetchLogo(new URL(LOGO_URL), ok.fetchImpl)
    assert.equal(logo.type, 'image/png')
    assert.equal(ok.seen[0]?.init?.redirect, 'error')

    const large = answering(new Uint8Array(LOGO_MAX_BYTES + 1).fill(0x89))
    await assert.rejects(fetchLogo(new URL(LOGO_URL), large.fetchImpl), { code: 'logo_too_large' })
    const svg = answering('<svg xmlns="http://www.w3.org/2000/svg"/>', { headers: { 'content-type': 'image/png' } })
    await assert.rejects(fetchLogo(new URL(LOGO_URL), svg.fetchImpl), { code: 'not_an_image' })
    const missing = answering('', { status: 404 })
    await assert.rejects(fetchLogo(new URL(LOGO_URL), missing.fetchImpl), { code: 'upstream_unavailable' })
  })

  it('answers GET /logo with the picture, its own type and a long CDN copy; a refused address with JSON', async () => {
    const fake = answering(PNG, { headers: { 'content-type': 'application/octet-stream' } })
    const app = createEdgeApp(loadConfig({ DEV_COUNTRY: 'DE', RATE_LIMIT_PER_MINUTE: '1000' }), {
      fetchImpl: fake.fetchImpl,
      log: () => undefined,
    })
    const server = createServer((req, res) => void app.handle(req, res))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    try {
      const answer = await fetch(`${base}/logo?u=${encodeURIComponent(LOGO_URL)}`)
      assert.equal(answer.status, 200)
      assert.equal(answer.headers.get('content-type'), 'image/png')
      assert.equal(answer.headers.get('x-content-type-options'), 'nosniff')
      assert.match(answer.headers.get('cache-control') ?? '', /s-maxage=86400/)
      assert.match(answer.headers.get('content-security-policy') ?? '', /default-src 'none'/)
      assert.deepEqual(new Uint8Array(await answer.arrayBuffer()), PNG)
      assert.equal(fake.seen.length, 1)

      const refused = await fetch(`${base}/logo?u=${encodeURIComponent('https://evil.example/a.png')}`)
      assert.equal(refused.status, 400)
      assert.equal(refused.headers.get('cache-control'), 'no-store')
      assert.equal(((await refused.json()) as { error: string }).error, 'invalid_query')
      assert.equal(fake.seen.length, 1)
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()))
    }
  })
})
