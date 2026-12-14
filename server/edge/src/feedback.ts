// In-app feedback. A person writes what does not work, what is awkward or an idea, adds
// up to three screenshots they picked themselves, sees on their phone exactly what goes, and sends it.
// Edge checks it, counts it and forwards it to the operator's Telegram bot; it keeps none of it. Only
// counters stay: how many feedbacks one account and everyone together sent on a UTC day, and how many
// bytes. An account is counted under a keyed hash (`f1_…`), never its key subject, so the counters do
// not say who wrote; the sweep deletes a day's counters once the next day is over.
//
// Nothing goes on its own: the feedback holds the kind, the text, the screenshots and four facts about
// the phone (model, system, app version, language), all shown on the phone before sending. The @name
// goes only when the person ticks "you may answer me", and then Edge reads it itself from the key that
// signed, so nobody can sign a feedback as someone else. The bot token and the operator's chat id live in
// Edge's environment only.

import { createHmac } from 'node:crypto'

import { HttpError } from './http.ts'
import { connect, type Database } from './postgres.ts'
import { neverSent } from './telegram.ts'

const DAY_MS = 86_400_000

export const FEEDBACK_KINDS = ['broken', 'awkward', 'idea'] as const
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number]

/** The text, in UTF-16 units (as the app and Telegram count them). */
export const FEEDBACK_MAX_TEXT = 2000
export const FEEDBACK_MAX_IMAGES = 3
/** One screenshot after the phone re-encoded it, in bytes. One budget with the app (src/features/feedback). */
export const FEEDBACK_MAX_IMAGE_BYTES = 700 * 1024
/** The feedback as the app sends it (a JSON text, screenshots in base64), at most this many bytes in UTF-8. */
export const FEEDBACK_MAX_BYTES = 3 * 1024 * 1024
/** Feedbacks one account may send in a UTC day, and everyone together, and the bytes of everyone's day. */
export const FEEDBACK_PER_DAY = 5
export const FEEDBACK_PER_DAY_ALL = 300
export const FEEDBACK_BYTES_PER_DAY_ALL = 256 * 1024 * 1024
/** How long Edge waits for Telegram: a text, and an album being uploaded. */
export const FEEDBACK_TEXT_TIMEOUT_MS = 8_000
export const FEEDBACK_ALBUM_TIMEOUT_MS = 20_000
/** Telegram's limits: a caption and a message, in UTF-16 units. */
export const TELEGRAM_CAPTION_MAX = 1024
export const TELEGRAM_MESSAGE_MAX = 4096

export interface FeedbackDevice {
  /** The phone's maker and model, as the system names it: "Solana Seeker", "Google Pixel 8". */
  model: string
  /** "Android 15", "iOS 18.2". */
  os: string
  /** The app's version, with its build number: "0.1.0 (12)". */
  app: string
  /** The app's interface language: "uk", "en", "pt-BR". */
  language: string
}

/** A feedback as the app sends it: version 1. */
export interface Feedback {
  kind: FeedbackKind
  text: string
  /** The screenshots as JPEG bytes, with every metadata segment taken out (`stripJpegMetadata`). */
  images: Buffer[]
  device: FeedbackDevice
  /** The person ticked "you may answer me": their @name goes with it. */
  reply: boolean
}

export interface FeedbackConfig {
  /** The operator's feedback bot, from BotFather. Without it and the chat, `/feedback` answers 503. */
  token: string | null
  /** The operator's chat with the bot (`scripts/feedback-chat-id.ts` finds it). */
  chatId: string | null
  /** The Bot API origin; a loopback http address only for tests. */
  apiBase: string
  /** Only one of the token and the chat is set: feedback stays off, and `/health` says so. */
  incomplete: boolean
}

/** Whether feedback can reach the operator: the bot's token and the operator's chat, both. */
export function feedbackReady(config: FeedbackConfig): boolean {
  return config.token !== null && config.chatId !== null
}

function fail(field: string, message: string): never {
  throw new HttpError(400, 'invalid_feedback', `${field}: ${message}`)
}

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const END_OF_IMAGE = Buffer.from([0xff, 0xd9])
const MODEL = /^[\p{L}\p{N}][\p{L}\p{N} ._()+,/-]{0,63}$/u
const OS = /^(Android|iOS|iPadOS) [0-9]{1,3}(\.[0-9]{1,3}){0,2}$/
const APP = /^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}( \([0-9]{1,9}\))?$/
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/

/**
 * The feedback text the app signed, read strictly: unknown fields, an empty text, a long one or a file
 * that is not a JPEG are refused. Each screenshot comes back without its metadata segments.
 */
export function parseFeedback(text: unknown): Feedback {
  if (typeof text !== 'string' || text.length === 0) fail('feedback', 'the feedback as a JSON text')
  if (Buffer.byteLength(text, 'utf8') > FEEDBACK_MAX_BYTES) fail('feedback', 'too long')
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    fail('feedback', 'not JSON')
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('feedback', 'an object')
  const body = value as Record<string, unknown>
  const known = new Set(['v', 'kind', 'text', 'images', 'device', 'reply'])
  if (Object.keys(body).some((key) => !known.has(key))) fail('feedback', 'unknown fields')
  if (body.v !== 1) fail('v', 'version 1')
  const kind = FEEDBACK_KINDS.find((candidate) => candidate === body.kind)
  if (!kind) fail('kind', FEEDBACK_KINDS.join(', '))
  const said = body.text
  if (typeof said !== 'string' || said.trim().length === 0 || said.length > FEEDBACK_MAX_TEXT) {
    fail('text', `1–${FEEDBACK_MAX_TEXT} characters`)
  }
  if (said.includes('\u0000') || !said.isWellFormed()) fail('text', 'no U+0000 and no lone surrogate')
  if (!Array.isArray(body.images) || body.images.length > FEEDBACK_MAX_IMAGES) {
    fail('images', `0–${FEEDBACK_MAX_IMAGES} screenshots`)
  }
  const images = (body.images as unknown[]).map((item, index) => {
    if (typeof item !== 'string' || item.length % 4 !== 0 || !BASE64.test(item)) fail(`images[${index}]`, 'base64')
    const bytes = Buffer.from(item, 'base64')
    if (bytes.length === 0 || bytes.length > FEEDBACK_MAX_IMAGE_BYTES) {
      fail(`images[${index}]`, `at most ${FEEDBACK_MAX_IMAGE_BYTES} bytes`)
    }
    const clean = stripJpegMetadata(bytes)
    if (!clean) fail(`images[${index}]`, 'a JPEG')
    return clean
  })
  const device = body.device
  if (!device || typeof device !== 'object' || Array.isArray(device)) fail('device', 'an object')
  const facts = device as Record<string, unknown>
  if (Object.keys(facts).some((key) => !['model', 'os', 'app', 'language'].includes(key))) {
    fail('device', 'unknown fields')
  }
  const fact = (name: keyof FeedbackDevice, pattern: RegExp, form: string): string => {
    const raw = facts[name]
    if (typeof raw !== 'string' || !pattern.test(raw)) fail(`device.${name}`, form)
    return raw
  }
  const parsed: FeedbackDevice = {
    app: fact('app', APP, 'the version, such as 0.1.0 (12)'),
    language: fact('language', LANGUAGE, 'a language tag, such as uk'),
    model: fact('model', MODEL, 'the phone model, at most 64 characters'),
    os: fact('os', OS, 'the system and its version, such as Android 15'),
  }
  if (typeof body.reply !== 'boolean') fail('reply', 'true or false')
  return { device: parsed, images, kind, reply: body.reply, text: said }
}

/**
 * The JPEG without its metadata segments, or null when it is not a JPEG. Before the image data a JPEG
 * is a row of segments; Edge keeps only those the picture needs — JFIF (APP0), the colour profile
 * (APP2), Adobe's colour transform (APP14) and the coding tables — and drops Exif and XMP (APP1, where
 * a camera writes the time, the device and the place), IPTC (APP13), comments and every other APPn.
 * The phone re-encodes every screenshot already; this is the second guard.
 */
export function stripJpegMetadata(bytes: Buffer): Buffer | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  const kept: Buffer[] = [bytes.subarray(0, 2)]
  let at = 2
  while (at < bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]
    if (marker === undefined) return null
    // Fill bytes before a marker.
    if (marker === 0xff) {
      at += 1
      continue
    }
    // The end before any image data, or a marker that carries no length here: not a picture.
    if (marker === 0xd9 || marker === 0x00 || (marker >= 0xd0 && marker <= 0xd8)) return null
    if (at + 4 > bytes.length) return null
    const length = bytes.readUInt16BE(at + 2)
    if (length < 2 || at + 2 + length > bytes.length) return null
    const segment = bytes.subarray(at, at + 2 + length)
    // Start of scan: from here on it is image data, kept as it is up to the end of the image. Image data
    // never holds 0xFF 0xD9 (a 0xFF in it is followed by 0x00), so the first one is the end; whatever a
    // camera appends after it (a motion clip, a second picture) stays behind.
    if (marker === 0xda) {
      const end = bytes.indexOf(END_OF_IMAGE, at + 2 + length)
      if (end < 0) return null
      kept.push(bytes.subarray(at, end + 2))
      return Buffer.concat(kept)
    }
    const metadata = (marker >= 0xe1 && marker <= 0xef && marker !== 0xe2 && marker !== 0xee) || marker === 0xfe
    if (!metadata) kept.push(segment)
    at += 2 + length
  }
  return null
}

/** The kind as the operator reads it in the bot, in Ukrainian. */
export const FEEDBACK_KIND_LABEL: Record<FeedbackKind, string> = {
  awkward: '😕 Незручно',
  broken: '🐞 Не працює',
  idea: '💡 Ідея',
}

/**
 * The message the operator gets: the kind, the text, the phone in one line, and the @name to answer
 * only when the person ticked it. Plain text: Telegram reads no markup in it.
 */
export function feedbackMessage(feedback: Feedback, handle: string | null): string {
  const { app, language, model, os } = feedback.device
  const lines = [
    FEEDBACK_KIND_LABEL[feedback.kind],
    feedback.text.trim(),
    '',
    `${model} · ${os} · LUNKO ${app} · ${language}`,
  ]
  if (handle) lines.push(`Відповісти: @${handle}`)
  return lines.join('\n')
}

/** The counter of one account: a keyed hash of its key subject, never the subject itself. */
export function feedbackCounter(secret: Buffer, subject: string): string {
  return `f1_${createHmac('sha256', secret).update(`lunko feedback counter v1\n${subject}`).digest('base64url')}`
}

/** The UTC day of a moment, as the counters name it: `2026-12-10`. */
export function dayOf(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10)
}

/** Milliseconds until the UTC day of `ms` is over, when the limits of the day let one in again. */
function untilTomorrow(ms: number): number {
  return Math.max(1000, (Math.floor(ms / DAY_MS) + 1) * DAY_MS - ms)
}

export type FeedbackTaken =
  | { status: 'taken'; day: string }
  /** This account sent FEEDBACK_PER_DAY today. */
  | { status: 'limited'; retryAfterMs: number }
  /** Everyone together sent FEEDBACK_PER_DAY_ALL today, or FEEDBACK_BYTES_PER_DAY_ALL bytes. */
  | { status: 'full'; retryAfterMs: number }

interface DayCounts {
  mine: number
  all: number
  allBytes: number
}

/** The one rule both stores follow: the account's day first, then everyone's. */
function admit(day: DayCounts, bytes: number, now: number): FeedbackTaken | null {
  if (day.mine >= FEEDBACK_PER_DAY) return { retryAfterMs: untilTomorrow(now), status: 'limited' }
  if (day.all >= FEEDBACK_PER_DAY_ALL || day.allBytes + bytes > FEEDBACK_BYTES_PER_DAY_ALL) {
    return { retryAfterMs: untilTomorrow(now), status: 'full' }
  }
  return null
}

/** The everyone-together counter of a day. */
export const FEEDBACK_ALL = 'all'

export interface FeedbackStore {
  readonly kind: 'memory' | 'postgres'
  /** Counts one feedback of `bytes` from `counter` today, unless a limit of the day refuses it. */
  take(counter: string, bytes: number): Promise<FeedbackTaken>
  /** Takes back one that Telegram surely did not get, so the person may send it again. */
  giveBack(counter: string, bytes: number, day: string): Promise<void>
  /** Deletes the counters of the days before `day`; how many rows went. */
  sweep(day: string): Promise<number>
  close?(): Promise<void>
}

/** For tests and local development: the counters live as long as the process. */
export class MemoryFeedbackStore implements FeedbackStore {
  readonly kind = 'memory'
  private readonly counts = new Map<string, { day: string; sends: number; bytes: number }>()
  private readonly now: () => number

  constructor(now: () => number) {
    this.now = now
  }

  /** The counters as they are, for tests: never a text or a subject. */
  rows(): { day: string; counter: string; sends: number; bytes: number }[] {
    return [...this.counts.entries()].map(([key, row]) => ({ ...row, counter: key.slice(11) }))
  }

  private row(day: string, counter: string) {
    const key = `${day}|${counter}`
    let row = this.counts.get(key)
    if (!row) {
      row = { bytes: 0, day, sends: 0 }
      this.counts.set(key, row)
    }
    return row
  }

  async take(counter: string, bytes: number): Promise<FeedbackTaken> {
    const at = this.now()
    const day = dayOf(at)
    const mine = this.counts.get(`${day}|${counter}`)
    const all = this.counts.get(`${day}|${FEEDBACK_ALL}`)
    const refused = admit({ all: all?.sends ?? 0, allBytes: all?.bytes ?? 0, mine: mine?.sends ?? 0 }, bytes, at)
    if (refused) return refused
    for (const key of [counter, FEEDBACK_ALL]) {
      const row = this.row(day, key)
      row.sends += 1
      row.bytes += bytes
    }
    return { day, status: 'taken' }
  }

  async giveBack(counter: string, bytes: number, day: string): Promise<void> {
    // Everyone's count goes down only with the account's: what was never taken is never given back.
    const mine = this.counts.get(`${day}|${counter}`)
    if (!mine || mine.sends === 0) return
    for (const row of [mine, this.counts.get(`${day}|${FEEDBACK_ALL}`)]) {
      if (!row) continue
      row.sends = Math.max(0, row.sends - 1)
      row.bytes = Math.max(0, row.bytes - bytes)
    }
  }

  async sweep(day: string): Promise<number> {
    let removed = 0
    for (const [key, row] of this.counts) {
      if (row.day < day) {
        this.counts.delete(key)
        removed += 1
      }
    }
    return removed
  }
}

/**
 * The counters in Postgres (`edge.feedback_counts`, outside the schemas the data API exposes). The
 * feedbacks of one account go one at a time (an advisory lock on its counter), so its count is exact on
 * every instance; everyone's count has no lock of its own, so two accounts at the same moment may each
 * pass it by one.
 */
export function createPostgresFeedbackStore(
  databaseUrl: Database | string,
  now: () => number = Date.now,
): FeedbackStore {
  const sql = connect(databaseUrl)
  return {
    kind: 'postgres',
    async take(counter, bytes) {
      return (await sql.begin(async (tx) => {
        const at = now()
        const day = dayOf(at)
        await tx`select pg_advisory_xact_lock(hashtextextended(${`lunko-feedback.${counter}`}, 0))`
        const rows = await tx<{ counter: string; sends: number; bytes: string }[]>`
          select counter, sends, bytes::text as bytes from edge.feedback_counts
          where day = ${day}::date and counter in (${counter}, ${FEEDBACK_ALL})`
        const mine = rows.find((row) => row.counter === counter)
        const all = rows.find((row) => row.counter === FEEDBACK_ALL)
        const refused = admit(
          { all: all?.sends ?? 0, allBytes: Number(all?.bytes ?? 0), mine: mine?.sends ?? 0 },
          bytes,
          at,
        )
        if (refused) return refused
        await tx`
          insert into edge.feedback_counts (day, counter, sends, bytes)
          values (${day}::date, ${counter}, 1, ${bytes}), (${day}::date, ${FEEDBACK_ALL}, 1, ${bytes})
          on conflict (day, counter) do update
            set sends = edge.feedback_counts.sends + 1, bytes = edge.feedback_counts.bytes + excluded.bytes`
        return { day, status: 'taken' }
      })) as FeedbackTaken
    },
    async giveBack(counter, bytes, day) {
      // Everyone's count goes down only with the account's: what was never taken is never given back.
      await sql`
        with mine as (
          update edge.feedback_counts
          set sends = sends - 1, bytes = greatest(bytes - ${bytes}, 0)
          where day = ${day}::date and counter = ${counter} and sends > 0
          returning 1
        )
        update edge.feedback_counts
        set sends = greatest(sends - 1, 0), bytes = greatest(bytes - ${bytes}, 0)
        where day = ${day}::date and counter = ${FEEDBACK_ALL} and exists (select 1 from mine)`
    },
    async sweep(day) {
      const rows = await sql`delete from edge.feedback_counts where day < ${day}::date returning 1`
      return rows.length
    },
    async close() {
      await sql.end({ timeout: 5 })
    },
  }
}

/** The counters beside the stores Edge runs with: Postgres with a database, memory without. */
export function createFeedbackStore(database: Database | undefined, now: () => number): FeedbackStore {
  return database ? createPostgresFeedbackStore(database, now) : new MemoryFeedbackStore(now)
}

/**
 * What became of a feedback. `sent`: Telegram took it. `unsure`: no answer in time or a server error, so
 * it may be in the chat; it counts as sent, never sent twice. `not_sent`: it surely is not there (no
 * connection, or Telegram refused it, the bot's token too), so the person may send it again.
 */
export type FeedbackDelivery = 'sent' | 'unsure' | 'not_sent'

type Fetch = typeof fetch

/** One Bot API call. The token is part of the address only: never in a log line or an error. */
async function callBot(
  config: FeedbackConfig,
  method: string,
  body: FormData | Record<string, unknown>,
  timeoutMs: number,
  fetchImpl: Fetch,
): Promise<{ delivery: FeedbackDelivery; messageId: number | null }> {
  let response: Response
  try {
    response = await fetchImpl(`${config.apiBase}/bot${config.token}/${method}`, {
      body: body instanceof FormData ? body : JSON.stringify(body),
      headers: body instanceof FormData ? undefined : { 'content-type': 'application/json' },
      method: 'POST',
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    return { delivery: neverSent(error) ? 'not_sent' : 'unsure', messageId: null }
  }
  const answer = (await response.json().catch(() => null)) as {
    ok?: boolean
    result?: { message_id?: unknown } | { message_id?: unknown }[]
  } | null
  if (response.ok && answer?.ok === true) {
    const first = Array.isArray(answer.result) ? answer.result[0] : answer.result
    const id = first?.message_id
    return { delivery: 'sent', messageId: typeof id === 'number' ? id : null }
  }
  // A 4xx is Telegram refusing it (a wrong token, a gone chat, too many requests): it is not there.
  if (response.status >= 400 && response.status < 500) return { delivery: 'not_sent', messageId: null }
  return { delivery: 'unsure', messageId: null }
}

/** How long the watcher waits for Telegram to take one message. */
export const OPERATOR_TEXT_TIMEOUT_MS = 8_000

/**
 * One plain text to the operator's chat with the feedback bot: what the watcher (src/probe.ts) has to
 * say. Nothing of a person goes in it.
 */
export async function sendOperatorText(
  config: FeedbackConfig,
  text: string,
  fetchImpl: Fetch = fetch,
): Promise<FeedbackDelivery> {
  if (!feedbackReady(config)) return 'not_sent'
  const sent = await callBot(
    config,
    'sendMessage',
    { chat_id: config.chatId, link_preview_options: { is_disabled: true }, text: text.slice(0, TELEGRAM_MESSAGE_MAX) },
    OPERATOR_TEXT_TIMEOUT_MS,
    fetchImpl,
  )
  return sent.delivery
}

/**
 * Sends a feedback to the operator's chat. Without screenshots it is one message. With them it is one
 * album (or one photo) with the message as its caption; a message longer than a caption goes first on
 * its own and the screenshots follow as an answer to it.
 */
export async function forwardFeedback(
  config: FeedbackConfig,
  feedback: Feedback,
  handle: string | null,
  fetchImpl: Fetch = fetch,
): Promise<FeedbackDelivery> {
  if (!feedbackReady(config)) return 'not_sent'
  const chatId = config.chatId as string
  const message = feedbackMessage(feedback, handle).slice(0, TELEGRAM_MESSAGE_MAX)
  const asText = () =>
    callBot(
      config,
      'sendMessage',
      { chat_id: chatId, link_preview_options: { is_disabled: true }, text: message },
      FEEDBACK_TEXT_TIMEOUT_MS,
      fetchImpl,
    )
  if (feedback.images.length === 0) return (await asText()).delivery

  const caption = message.length <= TELEGRAM_CAPTION_MAX
  let replyTo: number | null = null
  if (!caption) {
    const first = await asText()
    if (first.delivery !== 'sent') return first.delivery
    replyTo = first.messageId
  }
  const form = new FormData()
  form.set('chat_id', chatId)
  if (replyTo !== null)
    form.set('reply_parameters', JSON.stringify({ allow_sending_without_reply: true, message_id: replyTo }))
  const photo = (bytes: Buffer, index: number) =>
    new File([new Uint8Array(bytes)], `feedback-${index + 1}.jpg`, { type: 'image/jpeg' })
  let method: string
  if (feedback.images.length === 1) {
    method = 'sendPhoto'
    form.set('photo', photo(feedback.images[0] as Buffer, 0))
    if (caption) form.set('caption', message)
  } else {
    method = 'sendMediaGroup'
    const media = feedback.images.map((bytes, index) => {
      form.set(`photo${index}`, photo(bytes, index))
      return { media: `attach://photo${index}`, type: 'photo', ...(index === 0 && caption ? { caption: message } : {}) }
    })
    form.set('media', JSON.stringify(media))
  }
  const album = await callBot(config, method, form, FEEDBACK_ALBUM_TIMEOUT_MS, fetchImpl)
  // The text went first and is in the chat: the feedback is there even if its screenshots are not.
  if (!caption && album.delivery !== 'sent') return 'unsure'
  return album.delivery
}
