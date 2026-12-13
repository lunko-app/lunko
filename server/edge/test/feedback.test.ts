// In-app feedback: `POST /feedback`, in memory, with a fake Telegram. Edge checks the
// feedback the person signed, counts it, forwards it to the operator's bot and keeps nothing of it but
// counters; the @name goes only with the person's tick, read by Edge from the key that signed.

import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { keySubject, SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import {
  FEEDBACK_ALL,
  FEEDBACK_BYTES_PER_DAY_ALL,
  FEEDBACK_MAX_IMAGE_BYTES,
  FEEDBACK_MAX_TEXT,
  FEEDBACK_PER_DAY,
  FEEDBACK_PER_DAY_ALL,
  feedbackCounter,
  MemoryFeedbackStore,
  stripJpegMetadata,
  TELEGRAM_CAPTION_MAX,
} from '../src/feedback.ts'
import { MemoryInboxStore } from '../src/inboxes.ts'
import { MemoryNameStore } from '../src/names.ts'
import { NETWORK_LIMITS, secondsToMidnight } from '../src/network-limits.ts'
import { newKeys, signWith, type Keys } from './fake-mainnet.ts'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()
const START = Date.parse('2026-12-10T10:00:00Z')
const DAY_MS = 86_400_000
const TOKEN = `7000000001:${'A'.repeat(35)}`
const CHAT = '123456789'
const NAME_BOT_TOKEN = `7000000002:${'B'.repeat(35)}`
const CRON_SECRET = 'c'.repeat(32)
/** The full health report is for the bearer of the scheduler secret. */
const REPORT = { authorization: `Bearer ${CRON_SECRET}` }
const SECRET = randomBytes(32)

/** One call Edge made to the Bot API: the method, the token in the address, the fields and the files. */
interface BotCall {
  method: string
  token: string
  fields: Record<string, string>
  files: Record<string, { name: string; type: string; bytes: Buffer }>
}

type BotMood = 'ok' | 'unauthorized' | 'refused' | 'down' | 'unreachable' | 'timeout'

/** The Bot API as Telegram answers it, or as it answers when it is unhappy, without a network. */
function fakeBot() {
  const calls: BotCall[] = []
  const moods: BotMood[] = []
  let nextId = 100
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const match = /^https:\/\/api\.telegram\.org\/bot([^/]+)\/(\w+)$/.exec(url)
    if (!match) throw new Error(`this test calls only the Bot API, not ${url}`)
    const [, token = '', method = ''] = match
    const call: BotCall = { fields: {}, files: {}, method, token }
    const body = init?.body
    if (body instanceof FormData) {
      for (const [key, value] of body.entries()) {
        if (typeof value === 'string') call.fields[key] = value
        else call.files[key] = { bytes: Buffer.from(await value.arrayBuffer()), name: value.name, type: value.type }
      }
    } else if (typeof body === 'string') {
      for (const [key, value] of Object.entries(JSON.parse(body) as Record<string, unknown>)) {
        call.fields[key] = typeof value === 'string' ? value : JSON.stringify(value)
      }
    }
    calls.push(call)
    const mood = moods.shift() ?? 'ok'
    const answer = (status: number, value: unknown) =>
      new Response(JSON.stringify(value), { headers: { 'content-type': 'application/json' }, status })
    switch (mood) {
      case 'unauthorized':
        return answer(401, { description: 'Unauthorized', error_code: 401, ok: false })
      case 'refused':
        return answer(400, { description: 'Bad Request: chat not found', error_code: 400, ok: false })
      case 'down':
        return answer(502, { description: 'Bad Gateway', error_code: 502, ok: false })
      case 'unreachable':
        throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } })
      case 'timeout':
        throw new DOMException('The operation was aborted due to timeout', 'TimeoutError')
      default: {
        const message = () => ({ chat: { id: Number(CHAT) }, message_id: nextId++ })
        const media = call.fields.media ? (JSON.parse(call.fields.media) as unknown[]) : []
        return answer(200, { ok: true, result: method === 'sendMediaGroup' ? media.map(message) : message() })
      }
    }
  }) as typeof fetch
  return { calls, fetchImpl, answerNext: (...next: BotMood[]) => moods.push(...next) }
}

async function startEdge(env: Record<string, string> = {}) {
  const clock = { now: START }
  const now = () => clock.now
  const names = new MemoryNameStore(now)
  const inboxes = new MemoryInboxStore(now)
  const feedback = new MemoryFeedbackStore(now)
  const bot = fakeBot()
  const logs: string[] = []
  const config = loadConfig({
    AUTH_CHALLENGE_SECRET: SECRET.toString('base64url'),
    CRON_SECRET,
    RATE_LIMIT_PER_MINUTE: '1000000',
    SKR_HOLD_UNTIL: '2026-01-01T00:00:00Z',
    TELEGRAM_FEEDBACK_BOT_TOKEN: TOKEN,
    TELEGRAM_FEEDBACK_CHAT_ID: CHAT,
    ...env,
  })
  const app = createEdgeApp(config, {
    feedback,
    fetchImpl: bot.fetchImpl,
    inboxes,
    log: (line) => logs.push(line),
    names,
    now,
  })
  const server = createServer((req, res) => void app.handle(req, res))
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  const post = (path: string, body: unknown) =>
    fetch(`${base}${path}`, {
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
  const get = (path: string, headers: Record<string, string> = {}) => fetch(`${base}${path}`, { headers })
  return { bot, clock, feedback, get, logs, names, post, close: () => server.close() }
}

type Edge = Awaited<ReturnType<typeof startEdge>>

async function nonceOf(edge: Edge): Promise<string> {
  return (await json(await edge.post('/auth/challenge', {}))).nonce as string
}

/** A person with a @name, as the app makes one. */
async function person(edge: Edge, handle: string): Promise<Keys> {
  const device = newKeys()
  const nonce = await nonceOf(edge)
  const claimed = await edge.post('/names', {
    handle,
    nonce,
    publicKey: device.hex,
    signature: signWith(device, SIGNED_MESSAGE.nameClaim(handle, nonce)).toString('hex'),
  })
  assert.equal(claimed.status, 201, `claim ${handle}`)
  return device
}

// A JPEG as a camera writes one: JFIF, Exif with a place, XMP, a colour profile, a comment, IPTC, the
// tables, the image data with a stuffed 0xFF, its end, and a clip appended after the end.
const segment = (marker: number, payload: Buffer) => {
  const head = Buffer.alloc(4)
  head.writeUInt8(0xff, 0)
  head.writeUInt8(marker, 1)
  head.writeUInt16BE(payload.length + 2, 2)
  return Buffer.concat([head, payload])
}
const JFIF = segment(0xe0, Buffer.from('JFIF\0\x01\x01\0\0\x01\0\x01\0\0', 'latin1'))
const EXIF = segment(
  0xe1,
  Buffer.from('Exif\0\0GPSLatitude 50.4501 GPSLongitude 30.5234 Make Xiaomi DateTime 2026', 'latin1'),
)
const XMP = segment(
  0xe1,
  Buffer.from('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>photoshop:City Kyiv</x:xmpmeta>', 'latin1'),
)
const ICC = segment(0xe2, Buffer.from('ICC_PROFILE\0\x01\x01sRGB', 'latin1'))
const COMMENT = segment(0xfe, Buffer.from('taken at home', 'latin1'))
const IPTC = segment(0xed, Buffer.from('Photoshop 3.0\0 By-line Olena', 'latin1'))
const TABLES = segment(0xdb, Buffer.alloc(65, 1))
const FRAME = segment(0xc0, Buffer.from([8, 0, 16, 0, 16, 1, 1, 0x11, 0]))
const SCAN = Buffer.concat([
  segment(0xda, Buffer.from([1, 1, 0, 0, 63, 0])),
  Buffer.from([0x12, 0xff, 0x00, 0x34, 0x56]),
])
const END = Buffer.from([0xff, 0xd9])
const SOI = Buffer.from([0xff, 0xd8])
const CAMERA_JPEG = Buffer.concat([
  SOI,
  JFIF,
  EXIF,
  XMP,
  ICC,
  COMMENT,
  IPTC,
  TABLES,
  FRAME,
  SCAN,
  END,
  Buffer.from('ftypmp42 motion clip'),
])
const CLEAN_JPEG = Buffer.concat([SOI, JFIF, ICC, TABLES, FRAME, SCAN, END])

const DEVICE = { app: '0.1.0 (12)', language: 'uk', model: 'Solana Seeker', os: 'Android 15' }

function feedbackText(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    v: 1,
    kind: 'broken',
    text: 'Після оплати в чаті квитанція відкривається порожньою.',
    images: [],
    device: DEVICE,
    reply: false,
    ...overrides,
  })
}

/** Sends `text` signed by `from` over a fresh challenge (or over what `signed` makes of it). */
async function send(edge: Edge, from: Keys, text: string, signed?: (nonce: string) => string) {
  const nonce = await nonceOf(edge)
  const digest = createHash('sha256').update(text, 'utf8').digest('hex')
  const message = signed ? signed(nonce) : SIGNED_MESSAGE.feedback(digest, nonce)
  return edge.post('/feedback', {
    feedback: text,
    nonce,
    publicKey: from.hex,
    signature: signWith(from, message).toString('hex'),
  })
}

async function withEdge(run: (edge: Edge) => Promise<void>, env: Record<string, string> = {}) {
  const edge = await startEdge(env)
  try {
    await run(edge)
  } finally {
    edge.close()
  }
}

describe('Lunko Edge · feedback to the operator’s bot', () => {
  it('is off without the bot and the chat, and one of the two does not stop Edge', async () => {
    for (const [env, telegram] of [
      [{ TELEGRAM_FEEDBACK_BOT_TOKEN: '', TELEGRAM_FEEDBACK_CHAT_ID: '' }, 'not_ready'],
      [{ TELEGRAM_FEEDBACK_CHAT_ID: '' }, 'incomplete'],
      [{ TELEGRAM_FEEDBACK_BOT_TOKEN: '' }, 'incomplete'],
    ] as const) {
      await withEdge(async (edge) => {
        const health = await json(await edge.get('/health', REPORT))
        assert.deepEqual(health.feedback, { store: 'memory', telegram })
        const device = await person(edge, 'olena_off')
        const answer = await send(edge, device, feedbackText())
        assert.equal(answer.status, 503)
        assert.equal((await json(answer)).error, 'feedback_off')
        assert.equal(edge.bot.calls.length, 0)
      }, env)
    }
    await withEdge(async (edge) => {
      assert.deepEqual((await json(await edge.get('/health', REPORT))).feedback, { store: 'memory', telegram: 'ready' })
      const text = JSON.stringify(await json(await edge.get('/health', REPORT)))
      assert.ok(!text.includes(TOKEN) && !text.includes(CHAT), 'health never shows the token or the chat')
    })
  })

  it('goes through the name bot when it has no bot of its own, and only once the operator’s chat is set', async () => {
    const nameBot = {
      TELEGRAM_BOT_TOKEN: NAME_BOT_TOKEN,
      TELEGRAM_FEEDBACK_BOT_TOKEN: '',
      TELEGRAM_WEBHOOK_SECRET: 'w'.repeat(32),
    }
    await withEdge(
      async (edge) => {
        assert.deepEqual((await json(await edge.get('/health', REPORT))).feedback, {
          store: 'memory',
          telegram: 'not_ready',
        })
        const answer = await send(edge, await person(edge, 'olena_nochat'), feedbackText())
        assert.equal((await json(answer)).error, 'feedback_off')
      },
      { ...nameBot, TELEGRAM_FEEDBACK_CHAT_ID: '' },
    )
    await withEdge(async (edge) => {
      assert.deepEqual((await json(await edge.get('/health', REPORT))).feedback, { store: 'memory', telegram: 'ready' })
      const answer = await send(edge, await person(edge, 'olena_namebot'), feedbackText())
      assert.equal(answer.status, 201)
      const sent = edge.bot.calls.filter((call) => call.method === 'sendMessage')
      assert.equal(sent.length, 1)
      assert.equal(sent[0]?.token, NAME_BOT_TOKEN)
      assert.equal(sent[0]?.fields.chat_id, CHAT)
    }, nameBot)
  })

  it('sends a text as one message to the operator’s chat, without the @name when it is not ticked', async () => {
    await withEdge(async (edge) => {
      const device = await person(edge, 'olena_text')
      const answer = await send(edge, device, feedbackText())
      assert.equal(answer.status, 201)
      assert.deepEqual(await json(answer), { received: true })
      assert.equal(edge.bot.calls.length, 1)
      const [call] = edge.bot.calls
      assert.equal(call?.method, 'sendMessage')
      assert.equal(call?.token, TOKEN)
      assert.equal(call?.fields.chat_id, CHAT)
      assert.equal(
        call?.fields.text,
        '🐞 Не працює\nПісля оплати в чаті квитанція відкривається порожньою.\n\nSolana Seeker · Android 15 · LUNKO 0.1.0 (12) · uk',
      )
      assert.equal(call?.fields.parse_mode, undefined, 'plain text: Telegram reads no markup in it')
      assert.ok(!call?.fields.text?.includes('olena_text'))
    })
  })

  it('adds the @name Edge reads from the signing key only when the person ticks it', async () => {
    await withEdge(async (edge) => {
      const device = await person(edge, 'olena_reply')
      assert.equal(
        (await send(edge, device, feedbackText({ kind: 'idea', reply: true, text: 'Темна тема віджета' }))).status,
        201,
      )
      assert.equal(
        edge.bot.calls[0]?.fields.text,
        '💡 Ідея\nТемна тема віджета\n\nSolana Seeker · Android 15 · LUNKO 0.1.0 (12) · uk\nВідповісти: @olena_reply',
      )
      // The app cannot name anyone: a @name in the feedback is an unknown field.
      const forged = await send(edge, device, feedbackText({ handle: 'someone_else', reply: true }))
      assert.equal(forged.status, 400)
      assert.equal((await json(forged)).error, 'invalid_feedback')
    })
  })

  it('sends screenshots as one album with the message as its caption, without metadata', async () => {
    await withEdge(async (edge) => {
      const device = await person(edge, 'olena_album')
      const images = [CAMERA_JPEG.toString('base64'), CLEAN_JPEG.toString('base64')]
      assert.equal((await send(edge, device, feedbackText({ images, kind: 'awkward' }))).status, 201)
      assert.equal(edge.bot.calls.length, 1)
      const [call] = edge.bot.calls
      assert.equal(call?.method, 'sendMediaGroup')
      assert.equal(call?.fields.chat_id, CHAT)
      const media = JSON.parse(call?.fields.media ?? '[]') as { type: string; media: string; caption?: string }[]
      assert.deepEqual(
        media.map(({ media: name, type }) => ({ name, type })),
        [
          { name: 'attach://photo0', type: 'photo' },
          { name: 'attach://photo1', type: 'photo' },
        ],
      )
      assert.match(media[0]?.caption ?? '', /^😕 Незручно\n/)
      assert.equal(media[1]?.caption, undefined)
      const first = call?.files.photo0
      assert.equal(first?.type, 'image/jpeg')
      assert.deepEqual(first?.bytes, CLEAN_JPEG, 'Exif, XMP, IPTC, the comment and the appended clip are gone')
      for (const word of ['Exif', 'GPS', 'xmpmeta', 'Photoshop', 'taken at home', 'motion clip']) {
        assert.ok(!first?.bytes.includes(word), `${word} is not sent`)
      }
      assert.deepEqual(call?.files.photo1?.bytes, CLEAN_JPEG)
    })
  })

  it('sends one screenshot as a photo, and a message too long for a caption first, with the photos under it', async () => {
    await withEdge(async (edge) => {
      const device = await person(edge, 'olena_photo')
      const image = [CLEAN_JPEG.toString('base64')]
      assert.equal((await send(edge, device, feedbackText({ images: image }))).status, 201)
      assert.equal(edge.bot.calls[0]?.method, 'sendPhoto')
      assert.match(edge.bot.calls[0]?.fields.caption ?? '', /^🐞 Не працює\n/)
      assert.deepEqual(edge.bot.calls[0]?.files.photo?.bytes, CLEAN_JPEG)

      const long = 'Довгий опис. '.repeat(Math.ceil(TELEGRAM_CAPTION_MAX / 13) + 5).trim()
      assert.ok(long.length > TELEGRAM_CAPTION_MAX && long.length <= FEEDBACK_MAX_TEXT)
      const images = [CLEAN_JPEG.toString('base64'), CLEAN_JPEG.toString('base64')]
      assert.equal((await send(edge, device, feedbackText({ images, text: long }))).status, 201)
      const [, text, album] = edge.bot.calls
      assert.equal(text?.method, 'sendMessage')
      assert.ok(text?.fields.text?.includes(long))
      assert.equal(album?.method, 'sendMediaGroup')
      const media = JSON.parse(album?.fields.media ?? '[]') as { caption?: string }[]
      assert.ok(media.every((item) => item.caption === undefined))
      assert.equal(JSON.parse(album?.fields.reply_parameters ?? '{}').message_id, 101, 'the album answers the message')
    })
  })

  it('refuses what the app does not build, and what was not signed', async () => {
    await withEdge(async (edge) => {
      const device = await person(edge, 'olena_strict')
      const refused = async (text: string, field: RegExp) => {
        const answer = await send(edge, device, text)
        assert.equal(answer.status, 400, text.slice(0, 80))
        const body = await json(answer)
        assert.equal(body.error, 'invalid_feedback')
        assert.match(body.message, field)
      }
      await refused(feedbackText({ v: 2 }), /^v:/)
      await refused(feedbackText({ kind: 'spam' }), /^kind:/)
      await refused(feedbackText({ text: '   ' }), /^text:/)
      await refused(feedbackText({ text: 'x'.repeat(FEEDBACK_MAX_TEXT + 1) }), /^text:/)
      await refused(feedbackText({ text: 'half \ud800' }), /^text:/)
      await refused(feedbackText({ images: Array(4).fill(CLEAN_JPEG.toString('base64')) }), /^images:/)
      await refused(feedbackText({ images: [Buffer.from('GIF89a…').toString('base64')] }), /^images\[0\]:/)
      await refused(feedbackText({ images: ['not base64!'] }), /^images\[0\]:/)
      const big = Buffer.concat([SOI, JFIF, TABLES, FRAME, SCAN, Buffer.alloc(FEEDBACK_MAX_IMAGE_BYTES), END])
      await refused(feedbackText({ images: [big.toString('base64')] }), /^images\[0\]:/)
      await refused(
        feedbackText({ images: [Buffer.concat([SOI, JFIF, TABLES, FRAME, SCAN]).toString('base64')] }),
        /^images\[0\]:/,
      )
      await refused(feedbackText({ device: { ...DEVICE, wallet: 'So1…' } }), /^device:/)
      await refused(feedbackText({ device: { ...DEVICE, model: 'Seeker\nОлена' } }), /^device\.model:/)
      await refused(feedbackText({ device: { ...DEVICE, os: 'Windows 11' } }), /^device\.os:/)
      await refused(feedbackText({ reply: 'yes' }), /^reply:/)
      await refused(feedbackText({ logs: ['…'] }), /^feedback: unknown fields/)

      // Signed over another text: the operator gets only what the person saw.
      const answer = await send(edge, device, feedbackText(), (nonce) => SIGNED_MESSAGE.feedback('0'.repeat(64), nonce))
      assert.equal(answer.status, 401)
      // Signed for another purpose.
      const other = await send(edge, device, feedbackText(), (nonce) => SIGNED_MESSAGE.messagingToken(nonce))
      assert.equal(other.status, 401)
      // A key without a @name.
      const stranger = await send(edge, newKeys(), feedbackText())
      assert.equal(stranger.status, 403)
      assert.equal((await json(stranger)).error, 'no_name')
      assert.equal(edge.bot.calls.length, 0, 'nothing refused reaches the owner')
    })
  })

  it('reads the screenshots only of feedback that an account with a @name signed', async () => {
    await withEdge(async (edge) => {
      const broken = feedbackText({ images: ['not base64!'] })
      const stranger = await send(edge, newKeys(), broken)
      assert.equal(stranger.status, 403, 'a key without a @name is refused before the images are read')
      assert.equal((await json(stranger)).error, 'no_name')
      const device = await person(edge, 'olena_order')
      const other = await send(edge, device, broken, (nonce) => SIGNED_MESSAGE.feedback('0'.repeat(64), nonce))
      assert.equal(other.status, 401, 'a signature over another text is refused before the images are read')
      assert.equal((await send(edge, device, broken)).status, 400, 'its own signed feedback is read, and refused')
    })
  })

  it('spends its challenge: the same signed feedback goes once', async () => {
    await withEdge(async (edge) => {
      const device = await person(edge, 'olena_once')
      const nonce = await nonceOf(edge)
      const text = feedbackText()
      const digest = createHash('sha256').update(text, 'utf8').digest('hex')
      const body = {
        feedback: text,
        nonce,
        publicKey: device.hex,
        signature: signWith(device, SIGNED_MESSAGE.feedback(digest, nonce)).toString('hex'),
      }
      assert.equal((await edge.post('/feedback', body)).status, 201)
      const again = await edge.post('/feedback', body)
      assert.equal(again.status, 409)
      assert.equal((await json(again)).error, 'nonce_used')
      assert.equal(edge.bot.calls.length, 1)
    })
  })
})

describe('Lunko Edge · feedback limits and what Edge keeps', () => {
  it(`takes ${FEEDBACK_PER_DAY} a UTC day from one account, and more the next day`, async () => {
    await withEdge(async (edge) => {
      const device = await person(edge, 'olena_limit')
      for (let i = 0; i < FEEDBACK_PER_DAY; i += 1) assert.equal((await send(edge, device, feedbackText())).status, 201)
      const over = await send(edge, device, feedbackText())
      assert.equal(over.status, 429)
      assert.equal((await json(over)).error, 'rate_limited')
      assert.equal(over.headers.get('retry-after'), String(14 * 3600), 'until the end of the UTC day')
      const other = await person(edge, 'andrii_limit')
      assert.equal((await send(edge, other, feedbackText())).status, 201, 'another account is counted on its own')
      edge.clock.now = START + 14 * 3600 * 1000
      assert.equal((await send(edge, device, feedbackText())).status, 201)
      assert.equal(edge.bot.calls.length, FEEDBACK_PER_DAY + 2)
    })
  })

  it('stops everyone’s day at its count and at its byte budget', async () => {
    const store = new MemoryFeedbackStore(() => START)
    for (let i = 0; i < FEEDBACK_PER_DAY_ALL; i += 1) assert.equal((await store.take(`f1_${i}`, 10)).status, 'taken')
    const full = await store.take('f1_next', 10)
    assert.equal(full.status, 'full')
    const bytes = new MemoryFeedbackStore(() => START)
    assert.equal((await bytes.take('f1_a', FEEDBACK_BYTES_PER_DAY_ALL - 100)).status, 'taken')
    assert.equal((await bytes.take('f1_b', 101)).status, 'full')
    assert.equal((await bytes.take('f1_b', 100)).status, 'taken')
    // What was never taken is never given back: everyone's count stays.
    await bytes.giveBack('f1_never', 50, '2026-12-10')
    assert.equal(bytes.rows().find((row) => row.counter === FEEDBACK_ALL)?.bytes, FEEDBACK_BYTES_PER_DAY_ALL)

    await withEdge(async (edge) => {
      for (let i = 0; i < FEEDBACK_PER_DAY_ALL; i += 1) await edge.feedback.take(`f1_seed${i}`, 10)
      const device = await person(edge, 'olena_full')
      const answer = await send(edge, device, feedbackText())
      assert.equal(answer.status, 503)
      assert.equal((await json(answer)).error, 'feedback_busy')
      assert.ok(Number(answer.headers.get('retry-after')) > 0)
      assert.equal(edge.bot.calls.length, 0)
    })
  })

  it('counts feedback a UTC day per network too, so new accounts do not lift the limit', async () => {
    await withEdge(async (edge) => {
      const { address } = NETWORK_LIMITS.feedback
      const people = await Promise.all(
        Array.from({ length: Math.ceil(address / FEEDBACK_PER_DAY) + 1 }, (_, n) => person(edge, `tester_${n}x`)),
      )
      // Feedback Telegram surely did not get counts nothing in the network either.
      edge.bot.answerNext(...Array<BotMood>(address).fill('unreachable'))
      for (let n = 0; n < address; n += 1) {
        const answer = await send(edge, people[n % people.length] as Keys, feedbackText())
        assert.equal(answer.status, 503, `undelivered ${n}`)
      }
      let sent = 0
      for (const device of people) {
        for (let n = 0; n < FEEDBACK_PER_DAY && sent < address; n += 1) {
          assert.equal((await send(edge, device, feedbackText())).status, 201, `feedback ${sent}`)
          sent += 1
        }
      }
      const over = await send(edge, people.at(-1) as Keys, feedbackText())
      assert.equal(over.status, 429)
      assert.equal((await json(over)).error, 'rate_limited')
      assert.equal(over.headers.get('retry-after'), String(secondsToMidnight(edge.clock.now)))
      assert.equal(edge.bot.calls.length, 2 * address, 'the refused one never reached the bot')
    })
  })

  it('gives the count back when Telegram surely did not get it, and keeps it when it may have', async () => {
    await withEdge(async (edge) => {
      const device = await person(edge, 'olena_retry')
      for (const mood of ['unauthorized', 'refused', 'unreachable'] as const) {
        edge.bot.answerNext(mood)
        const answer = await send(edge, device, feedbackText())
        assert.equal(answer.status, 503, mood)
        assert.equal((await json(answer)).error, 'feedback_unavailable')
      }
      const counter = feedbackCounter(SECRET, keySubject(Buffer.from(device.hex, 'hex')))
      assert.equal(edge.feedback.rows().find((row) => row.counter === counter)?.sends, 0, 'none of the three counts')
      for (const mood of ['down', 'timeout'] as const) {
        edge.bot.answerNext(mood)
        assert.equal(
          (await send(edge, device, feedbackText())).status,
          201,
          `${mood}: it may be there, never sent twice`,
        )
      }
      assert.equal(edge.feedback.rows().find((row) => row.counter === counter)?.sends, 2)
    })
  })

  it('keeps only counters, under a keyed hash, and the sweep deletes them once the next day is over', async () => {
    await withEdge(async (edge) => {
      const device = await person(edge, 'olena_keeps')
      const text = feedbackText({ images: [CAMERA_JPEG.toString('base64')], reply: true })
      assert.equal((await send(edge, device, text)).status, 201)
      const subject = keySubject(Buffer.from(device.hex, 'hex'))
      const rows = edge.feedback.rows()
      assert.deepEqual(rows.map((row) => row.counter).sort(), [FEEDBACK_ALL, feedbackCounter(SECRET, subject)].sort())
      assert.ok(rows.every((row) => row.counter === FEEDBACK_ALL || /^f1_[A-Za-z0-9_-]{43}$/.test(row.counter)))
      assert.ok(rows.every((row) => !row.counter.includes(subject)))
      assert.ok(rows.every((row) => row.sends === 1 && row.bytes === Buffer.byteLength(text)))
      assert.deepEqual(Object.keys(rows[0] ?? {}).sort(), ['bytes', 'counter', 'day', 'sends'])
      // The log says what happened, never who or what.
      assert.ok(edge.logs.includes('feedback sent images=1'))
      for (const line of edge.logs) assert.ok(!/olena|квитанція|Seeker|123456789|7000000001/i.test(line), line)

      const sweep = () => edge.get('/cron/sweep', { authorization: `Bearer ${CRON_SECRET}` })
      edge.clock.now = START + DAY_MS
      assert.equal((await json(await sweep())).feedback.removed, 0, 'yesterday’s counters stay through today')
      edge.clock.now = START + 2 * DAY_MS
      assert.equal((await json(await sweep())).feedback.removed, 2)
      assert.equal(edge.feedback.rows().length, 0)
    })
  })
})

describe('stripJpegMetadata', () => {
  it('keeps a clean JPEG as it is, and refuses what is not one', () => {
    assert.deepEqual(stripJpegMetadata(CLEAN_JPEG), CLEAN_JPEG)
    assert.deepEqual(stripJpegMetadata(CAMERA_JPEG), CLEAN_JPEG)
    assert.equal(stripJpegMetadata(Buffer.from('\x89PNG\r\n', 'latin1')), null)
    assert.equal(stripJpegMetadata(Buffer.concat([SOI, END])), null, 'no image data')
    assert.equal(stripJpegMetadata(Buffer.concat([SOI, JFIF.subarray(0, 6)])), null, 'cut short')
  })
})
