import assert from 'node:assert/strict'
import { request } from 'node:http'
import { after, before, describe, it } from 'node:test'

import { WSOL_MINT } from '../src/market.ts'
import {
  BROKEN_SIGNATURE,
  CG_KEY,
  DFLOW_KEY,
  EMPTY_CLOSED_SIGNATURE,
  EXPIRED_MOVED_SIGNATURE,
  FAILED_FOREIGN_SIGNATURE,
  FOREIGN_FILL_SIGNATURE,
  FOREIGN_REVERT_SIGNATURE,
  getJson,
  ISO,
  JUP,
  MISSING_SIGNATURE,
  ONE_SIDED_SIGNATURE,
  OPEN_SIGNATURE,
  PART_SIGNATURE,
  RETURNED_SIGNATURE,
  SHORT_FILL_SIGNATURE,
  SIGNATURE,
  SIGNED_TX,
  startEdge,
  TOTALS_OFF_SIGNATURE,
  TSLA,
  UNKNOWN_STATUS_SIGNATURE,
  USDC,
  USER,
  ZERO_ENTRIES_SIGNATURE,
  type Edge,
} from './fake-providers.ts'
import { REPORT_HEADERS } from './health-report.ts'

// Swaps and tokenized stocks: Edge adds the key, the person's wallet signs, Edge signs nothing.

const post = (edge: Edge, path: string, body: unknown) =>
  getJson(edge, path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

/** An order: the wallet address travels in the body, never in the path or query. */
const order = (edge: Edge, body: unknown) => post(edge, '/swap/order', body)
const orderStatus = (edge: Edge, body: unknown) => post(edge, '/swap/order-status', body)

/** Sends `parts` as a chunked body, with no content-length, and answers the status and error code. */
function sendChunked(
  edge: Edge,
  path: string,
  parts: string[],
): Promise<{ status: number; error: string; withLength: boolean }> {
  return new Promise((resolve, reject) => {
    const req = request(
      `${edge.base}${path}`,
      { method: 'POST', headers: { 'content-type': 'application/json' } },
      (res) => {
        let text = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => {
          text += chunk
        })
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            error: JSON.parse(text).error,
            withLength: req.hasHeader('content-length'),
          }),
        )
      },
    )
    req.on('error', reject)
    for (const part of parts) req.write(part)
    req.end()
  })
}

describe('Lunko Edge · swap', () => {
  let edge: Edge

  before(async () => {
    edge = await startEdge()
  })
  after(() => edge.server.close())

  it('lists tradable stocks with ticker and issuer, from cache for an hour', async () => {
    const first = await getJson(edge, '/swap/equities')
    assert.equal(first.status, 200)
    assert.deepEqual(
      first.body.data.map((item: { ticker: string; provider: string }) => `${item.ticker}/${item.provider}`),
      ['AAPL/xstocks', 'NVDA/backpack', 'TSLA/xstocks'],
    )
    assert.equal(first.body.cache, 'miss')
    assert.match(first.body.asOf, ISO)
    const call = edge.calls.at(-1)
    assert.equal(call?.url, 'https://quote-api.dflow.net/equities')
    assert.equal(call?.headers['x-api-key'], DFLOW_KEY)
    assert.equal((await getJson(edge, '/swap/equities')).body.cache, 'hit')
  })

  it('makes a stock order with market makers, settled later and sent through Edge', async () => {
    const { status, body, text } = await order(edge, {
      inputMint: USDC,
      outputMint: TSLA,
      amount: '1000000',
      userPublicKey: USER,
    })
    assert.equal(status, 200)
    assert.equal(body.execution, 'async')
    assert.equal(body.submit, 'edge')
    assert.deepEqual(body.stock, { ticker: 'TSLA', provider: 'xstocks' })
    assert.equal(body.data.outAmount, '1234')
    assert.match(body.asOf, ISO)
    const call = edge.calls.findLast((candidate) => candidate.path === '/order')
    assert.ok(call)
    const query = new URL(call.url).searchParams
    assert.deepEqual(Object.fromEntries(query), {
      amount: '1000000',
      dynamicComputeUnitLimit: 'true',
      includeJitoSandwichMitigationAccount: 'true',
      inputMint: USDC,
      outputMint: TSLA,
      slippageBps: 'auto',
      transactionVersion: 'v0',
      userPublicKey: USER,
      enableRfq: 'true',
    })
    assert.equal(call.headers['x-api-key'], DFLOW_KEY)
    assert.ok(!/private/i.test(text), 'an ordinary swap is never called private')
    assert.ok(!text.includes(DFLOW_KEY) && !text.includes(CG_KEY))
  })

  it('makes an ordinary token swap without market makers, sent by the wallet', async () => {
    const { status, body } = await order(edge, {
      inputMint: WSOL_MINT,
      outputMint: JUP,
      amount: '100000000',
      slippageBps: 50,
      transactionVersion: 'v1',
    })
    assert.equal(status, 200)
    assert.equal(body.execution, 'sync')
    assert.equal(body.submit, 'rpc')
    assert.equal(body.stock, null)
    const query = new URL(edge.calls.findLast((call) => call.path === '/order')?.url ?? '').searchParams
    assert.equal(query.get('enableRfq'), null)
    assert.equal(query.get('userPublicKey'), null)
    assert.equal(query.get('slippageBps'), '50')
    assert.equal(query.get('transactionVersion'), 'v1')
  })

  it('refuses a malformed order before asking the provider', async () => {
    const before = edge.calls.length
    const good = { inputMint: USDC, outputMint: JUP, amount: '1000' }
    for (const request of [
      { ...good, inputMint: 'USDC' },
      { ...good, outputMint: USDC },
      { ...good, amount: '0' },
      { ...good, amount: '1.5' },
      { ...good, amount: '-1' },
      { ...good, amount: '123456789012345678901' },
      { ...good, amount: 1000 },
      { ...good, userPublicKey: '0xabc' },
      { ...good, slippageBps: 0 },
      { ...good, slippageBps: 5001 },
      { ...good, slippageBps: 1.5 },
      { ...good, slippageBps: '50' },
      { ...good, slippageBps: 'max' },
      { ...good, transactionVersion: 'legacy' },
      [good],
      null,
      'order',
    ]) {
      const { status, body } = await order(edge, request)
      assert.equal(status, 400, JSON.stringify(request))
      assert.equal(body.error, 'invalid_request')
    }
    assert.equal(edge.calls.length, before)
  })

  it('takes no order whose wallet address is in the query', async () => {
    const before = edge.calls.length
    const query = new URLSearchParams({ inputMint: USDC, outputMint: TSLA, amount: '1000000', userPublicKey: USER })
    const { status, body } = await getJson(edge, `/swap/order?${query.toString()}`)
    assert.equal(status, 405)
    assert.equal(body.error, 'method_not_allowed')
    assert.equal((await getJson(edge, `/swap/order-status?signature=${SIGNATURE}`)).status, 405)
    assert.equal(edge.calls.length, before, 'nothing reaches the provider')
  })

  it('turns a refused order into 422 with a short reason and none of the provider text', async () => {
    const refused = await order(edge, { inputMint: USDC, outputMint: JUP, amount: '999' })
    assert.equal(refused.status, 422)
    assert.deepEqual(
      { error: refused.body.error, reason: refused.body.reason },
      { error: 'order_rejected', reason: 'route_not_found' },
    )
    assert.ok(!refused.text.includes('Route not found'))
    const odd = await order(edge, { inputMint: USDC, outputMint: JUP, amount: '998' })
    assert.equal(odd.body.reason, 'rejected')
    const failed = await order(edge, { inputMint: USDC, outputMint: JUP, amount: '500' })
    assert.equal(failed.status, 502)
    assert.equal(failed.body.error, 'upstream_unavailable')
    assert.ok(!/dflow|internal provider detail/i.test(failed.text), failed.text)
  })

  it('sends a signed stock transaction and answers its signature, or that the outcome is unknown', async () => {
    const sent = await post(edge, '/swap/submit', { transaction: SIGNED_TX })
    assert.equal(sent.status, 200)
    assert.deepEqual(sent.body, { signature: SIGNATURE })
    const call = edge.calls.at(-1)
    assert.equal(call?.url, 'https://submit.equities-api.dflow.net/submit-transaction')
    assert.equal(call?.headers['x-api-key'], DFLOW_KEY)
    assert.deepEqual(JSON.parse(call?.body ?? '{}'), {
      id: 1,
      jsonrpc: '2.0',
      method: 'sendTransaction',
      params: [SIGNED_TX, { encoding: 'base64' }],
    })

    // Only the refusals the provider documents say the transaction was not taken.
    for (const [mode, reason] of [
      ['invalid_params', 'invalid_transaction'],
      ['invalid_signatures', 'invalid_signatures'],
      ['blockhash', 'blockhash_expired'],
      ['reason', 'quote_expired'],
      ['other_reason', 'rejected'],
      ['rejected_plain', 'rejected'],
    ] as const) {
      edge.state.submit = mode
      const { status, body, text } = await post(edge, '/swap/submit', { transaction: SIGNED_TX })
      assert.equal(status, 422, mode)
      assert.deepEqual({ error: body.error, reason: body.reason }, { error: 'submit_rejected', reason }, mode)
      assert.ok(!/decode|verification failure|Blockhash not found|Provider wording|market_closed/.test(text), text)
    }
    // Any other answer, after which the transaction may already be on its way, is "unknown", never
    // "try again": an error without a code, with a code given as text, with a code Edge does not know,
    // or with a known reason under "failed to confirm".
    const unknown = [
      'unknown',
      'no_code',
      'string_code',
      'other_code',
      'reason_unknown_code',
      'internal',
      'timeout',
      'error_500',
      'error_502',
      'error_503',
      'garbled',
      'empty',
      'bad_result',
      'network',
    ] as const
    const failuresBefore = (await getJson(edge, '/health', { headers: REPORT_HEADERS })).body.swap.failures as number
    for (const mode of unknown) {
      edge.state.submit = mode
      const { status, body } = await post(edge, '/swap/submit', { transaction: SIGNED_TX })
      assert.equal(status, 202, mode)
      assert.deepEqual(body, { signature: null, outcome: 'unknown' })
    }
    const failuresAfter = (await getJson(edge, '/health', { headers: REPORT_HEADERS })).body.swap.failures as number
    assert.equal(failuresAfter - failuresBefore, unknown.length, 'each unknown answer counts as a provider failure')
    // Only a refusal before the provider took the transaction may say "try again later".
    for (const [mode, status] of [
      ['rate_limited', 503],
      ['forbidden', 502],
    ] as const) {
      edge.state.submit = mode
      const refused = await post(edge, '/swap/submit', { transaction: SIGNED_TX })
      assert.equal(refused.status, status, mode)
      assert.equal(refused.body.error, 'upstream_unavailable', mode)
    }
    edge.state.submit = 'ok'

    for (const transaction of [undefined, 42, 'abc', 'not base64 at all!'.repeat(10), 'A'.repeat(5468)]) {
      const { status, body } = await post(edge, '/swap/submit', { transaction })
      assert.equal(status, 400)
      assert.equal(body.error, 'invalid_transaction')
    }
    const plain = await getJson(edge, '/swap/submit', { method: 'POST', body: SIGNED_TX })
    assert.equal(plain.status, 415)
  })

  it('tracks an asynchronous order: what was filled, what came back, and the outcome from the sums', async () => {
    const ask = (signature: string, extra: Record<string, unknown> = {}) =>
      orderStatus(edge, { signature, inputMint: USDC, outputMint: TSLA, inAmount: '1000000', ...extra })
    const tracked = await ask(SIGNATURE, { lastValidBlockHeight: 350_000_000 })
    assert.equal(tracked.status, 200)
    assert.deepEqual(tracked.body.data, {
      status: 'closed',
      inAmount: '1000000',
      outAmount: '4000',
      fills: [{ signature: '2'.repeat(88), inputMint: USDC, inAmount: '1000000', outputMint: TSLA, outAmount: '4000' }],
      reverts: [],
      received: '4000',
      returned: '0',
      outcome: 'filled',
    })
    const query = new URL(edge.calls.at(-1)?.url ?? '').searchParams
    assert.deepEqual(
      Object.fromEntries(query),
      { signature: SIGNATURE, lastValidBlockHeight: '350000000' },
      "the order's mints and input stay with Edge",
    )

    const part = (await ask(PART_SIGNATURE)).body.data
    assert.deepEqual([part.outcome, part.received, part.returned], ['filled_partly', '2400', '400000'])
    assert.deepEqual(part.reverts, [{ signature: '3'.repeat(88), mint: USDC, amount: '400000' }])
    assert.equal(new URL(edge.calls.at(-1)?.url ?? '').searchParams.get('lastValidBlockHeight'), null)

    const returned = (await ask(RETURNED_SIGNATURE, { lastValidBlockHeight: null })).body.data
    assert.deepEqual(
      [returned.outcome, returned.fills, returned.received, returned.returned],
      ['returned', [], '0', '1000000'],
    )

    const zero = (await ask(ZERO_ENTRIES_SIGNATURE)).body.data
    assert.deepEqual(
      [zero.outcome, zero.fills.length, zero.reverts],
      ['filled', 1, []],
      'entries that moved nothing do not count',
    )

    for (const [signature, why] of [
      [SHORT_FILL_SIGNATURE, 'a fill short of the input, with nothing back, is never filled'],
      [TOTALS_OFF_SIGNATURE, 'totals that are not the sum of the fills'],
      [ONE_SIDED_SIGNATURE, 'a fill with nothing on one side'],
      [EMPTY_CLOSED_SIGNATURE, 'closed with nothing filled and nothing back'],
      [EXPIRED_MOVED_SIGNATURE, 'expired, yet something moved'],
    ] as const) {
      const answer = await ask(signature)
      assert.equal(answer.status, 200, why)
      assert.equal(answer.body.data.outcome, 'mismatch', why)
    }
    assert.equal(
      (await ask(SIGNATURE, { inAmount: '2000000' })).body.data.outcome,
      'mismatch',
      'filled against a larger order',
    )

    // Only entries in the order's own mints are summed; an entry in another token claims nothing.
    const foreignRevert = (await ask(FOREIGN_REVERT_SIGNATURE)).body.data
    assert.deepEqual(
      [foreignRevert.outcome, foreignRevert.received, foreignRevert.returned, foreignRevert.reverts.length],
      ['mismatch', '2400', '400000', 2],
      'a revert of the output token is listed, never added to what came back',
    )
    assert.equal((await ask(FOREIGN_FILL_SIGNATURE)).body.data.outcome, 'mismatch', 'a fill into another token')
    const foreignFill = (await ask(FOREIGN_FILL_SIGNATURE)).body.data
    assert.deepEqual([foreignFill.received, foreignFill.fills.length], ['4000', 2], 'listed, not counted as received')
    assert.equal(
      (await ask(FAILED_FOREIGN_SIGNATURE)).body.data.outcome,
      'mismatch',
      'failed, yet another token came back',
    )
    for (const [extra, why] of [
      [{ outputMint: JUP }, 'filled into a token the order did not ask for'],
      [{ inputMint: TSLA, outputMint: USDC }, 'the order the other way round'],
    ] as const) {
      assert.equal((await ask(SIGNATURE, extra)).body.data.outcome, 'mismatch', why)
    }
    const otherInput = (await ask(RETURNED_SIGNATURE, { inputMint: JUP })).body.data
    assert.deepEqual(
      [otherInput.outcome, otherInput.returned],
      ['mismatch', '0'],
      'a revert of a token the order did not spend',
    )

    const open = (await ask(OPEN_SIGNATURE)).body.data
    assert.deepEqual(open, {
      status: 'open',
      inAmount: '0',
      outAmount: '0',
      fills: [],
      reverts: [],
      received: '0',
      returned: '0',
      outcome: null,
    })

    const unknown = await ask(UNKNOWN_STATUS_SIGNATURE)
    assert.equal(unknown.status, 200, 'a status Edge does not know: ask again later, not a failure')
    assert.deepEqual(unknown.body.data, {
      status: 'unknown',
      inAmount: null,
      outAmount: null,
      fills: [],
      reverts: [],
      received: null,
      returned: null,
      outcome: null,
    })

    const missing = await ask(MISSING_SIGNATURE)
    assert.equal(missing.status, 404)
    assert.equal(missing.body.error, 'no_order')
    const broken = await ask(BROKEN_SIGNATURE)
    assert.equal(broken.status, 502, 'a malformed answer is never read as money received')
    assert.equal(broken.body.error, 'upstream_unavailable')
    const mints = { inputMint: USDC, outputMint: TSLA }
    for (const request of [
      { ...mints, signature: 'abc', inAmount: '1000000' },
      { ...mints, signature: SIGNATURE },
      { ...mints, signature: SIGNATURE, inAmount: '0' },
      { ...mints, signature: SIGNATURE, inAmount: 1000000 },
      { ...mints, signature: SIGNATURE, inAmount: '1.5' },
      { ...mints, signature: SIGNATURE, inAmount: '1000000', lastValidBlockHeight: 'soon' },
      { ...mints, signature: SIGNATURE, inAmount: '1000000', lastValidBlockHeight: -1 },
      { ...mints, signature: SIGNATURE, inAmount: '1000000', lastValidBlockHeight: 1.5 },
      { signature: SIGNATURE, inAmount: '1000000' },
      { signature: SIGNATURE, inAmount: '1000000', inputMint: USDC },
      { signature: SIGNATURE, inAmount: '1000000', inputMint: USDC, outputMint: 'not a mint' },
      { signature: SIGNATURE, inAmount: '1000000', inputMint: USDC, outputMint: USDC },
      {},
      null,
    ]) {
      const { status, body } = await orderStatus(edge, request)
      assert.equal(status, 400, JSON.stringify(request))
      assert.equal(body.error, 'invalid_request')
    }
  })

  it('refuses a body over its limit with 413, with a length or without one', async () => {
    const empty = JSON.stringify({ pad: '' })
    const sized = (bytes: number) => JSON.stringify({ pad: 'x'.repeat(bytes - empty.length) })
    const send = (path: string, body: string) =>
      getJson(edge, path, { method: 'POST', headers: { 'content-type': 'application/json' }, body })
    for (const [path, limit] of [
      ['/swap/order', 1024],
      ['/swap/order-status', 512],
    ] as const) {
      assert.equal(Buffer.byteLength(sized(limit + 1)), limit + 1)
      const over = await send(path, sized(limit + 1))
      assert.equal(over.status, 413, `${path}: ${limit + 1} bytes`)
      assert.equal(over.body.error, 'payload_too_large')
      assert.equal(
        (await send(path, sized(limit))).status,
        400,
        `${path}: ${limit} bytes are read, then refused as a request`,
      )
    }
    const chunked = await sendChunked(edge, '/swap/order', [`{"pad":"${'x'.repeat(600)}`, `${'x'.repeat(600)}"}`])
    assert.equal(chunked.withLength, false, 'sent in chunks, with no content-length')
    assert.deepEqual([chunked.status, chunked.error], [413, 'payload_too_large'])
  })

  it('keeps the logs free of mints, amounts and signatures', () => {
    for (const secret of [USDC, TSLA, USER, SIGNATURE, '1000000']) {
      assert.ok(
        edge.logs.every((line) => !line.includes(secret)),
        secret,
      )
    }
    assert.ok(edge.logs.some((line) => line.startsWith('POST /swap/order 200')))
    assert.ok(edge.logs.some((line) => line.startsWith('POST /swap/order-status 200')))
  })
})

describe('Lunko Edge · swap without the provider', () => {
  it('still quotes ordinary swaps when the stock list is unavailable', async () => {
    const edge = await startEdge()
    try {
      edge.state.equitiesStatus = 500
      const swap = await order(edge, { inputMint: WSOL_MINT, outputMint: JUP, amount: '1000' })
      assert.equal(swap.status, 200)
      assert.equal(swap.body.stock, null)
      const list = await getJson(edge, '/swap/equities')
      assert.equal(list.status, 502)
      assert.equal(list.body.error, 'upstream_unavailable')
      // The crypto section does not depend on the stock list either.
      assert.equal((await getJson(edge, '/market/list?section=crypto')).status, 200)
    } finally {
      edge.server.close()
    }
  })

  it('serves the last good stock list for a day when the provider fails', async () => {
    const edge = await startEdge()
    try {
      const good = await getJson(edge, '/swap/equities')
      edge.advance(2 * 60 * 60_000)
      edge.state.equitiesStatus = 503
      const stale = await getJson(edge, '/swap/equities')
      assert.equal(stale.status, 200)
      assert.equal(stale.body.stale, true)
      assert.equal(stale.body.asOf, good.body.asOf)
      edge.advance(23 * 60 * 60_000)
      assert.equal((await getJson(edge, '/swap/equities')).status, 502)
    } finally {
      edge.server.close()
    }
  })

  it('uses the keyless test endpoints outside production when no key is set', async () => {
    const edge = await startEdge({ DFLOW_API_KEY: '' })
    try {
      // They have no stock list: stocks need the key even in development; ordinary swaps do not.
      assert.equal((await getJson(edge, '/swap/equities')).status, 502)
      assert.equal(edge.calls.at(-1)?.url, 'https://dev-quote-api.dflow.net/equities')
      assert.equal(edge.calls.at(-1)?.headers['x-api-key'], undefined)
      const quote = await order(edge, { inputMint: WSOL_MINT, outputMint: JUP, amount: '1000' })
      assert.equal(quote.status, 200)
      assert.equal(quote.body.stock, null)
      assert.equal(new URL(edge.calls.at(-1)?.url ?? '').host, 'dev-quote-api.dflow.net')
      assert.equal(
        (
          await getJson(edge, '/swap/submit', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ transaction: SIGNED_TX }),
          })
        ).status,
        200,
      )
      assert.equal(edge.calls.at(-1)?.url, 'https://submit.dev-equities-api.dflow.net/submit-transaction')
      const health = await getJson(edge, '/health', { headers: REPORT_HEADERS })
      assert.equal(health.body.swap.mode, 'developer')
    } finally {
      edge.server.close()
    }
  })

  it('answers 503 swap_unavailable when swaps are off, while the coin sections still work', async () => {
    const edge = await startEdge({}, { config: (config) => ({ ...config, dflow: { apiKey: undefined, mode: 'off' } }) })
    try {
      const calls = edge.calls.length
      for (const answer of [
        await getJson(edge, '/swap/equities'),
        await order(edge, { inputMint: USDC, outputMint: JUP, amount: '1000' }),
        await orderStatus(edge, { signature: SIGNATURE, inputMint: USDC, outputMint: TSLA, inAmount: '1000000' }),
        await getJson(edge, '/market/list?section=stocks'),
      ]) {
        assert.equal(answer.status, 503, answer.text)
        assert.equal(answer.body.error, 'swap_unavailable')
      }
      assert.ok(edge.calls.slice(calls).every((call) => !call.host.endsWith('dflow.net')))
      assert.equal((await getJson(edge, '/market/list?section=crypto')).status, 200)
    } finally {
      edge.server.close()
    }
  })
})
