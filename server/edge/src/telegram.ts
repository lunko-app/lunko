// The Telegram bot of one message. A person who asks for it on their reservation page gets a start
// link with a one-time code (never the name, never the key) and presses Start. The bot keeps the chat
// until the one message about their wave goes out, `/stop`, or the reservation is deleted, whichever
// comes first, and then forgets it. Nothing a person writes to the bot is logged or stored.
//
// A conversation with the bot is a conversation with our server, and every answer says so. Every
// message also says that we never ask for a seed phrase, a password or money.
//
// Updates come to `POST /telegram/webhook` with the secret header Telegram sends; answers go back in
// the webhook response itself (a `sendMessage` method), so a reply needs no outgoing call. Only the
// one message about the wave is sent by Edge, from the sweep (src/sweep.ts).

import { timingSafeEqual } from 'node:crypto'
import type { IncomingMessage } from 'node:http'

import type { EdgeConfig, TelegramConfig } from './config.ts'
import { HttpError, readJsonBody, sendJson } from './http.ts'
import { CODE_PATTERN, codeHashOf, type Locale, type ReservationStore } from './reservations.ts'
import type { Route } from './route.ts'

/** What the person agreed to by pressing Start; stored with the chat until it is forgotten. */
export const TELEGRAM_CONSENT = 'one-wave-message-v1'
/** A send to Telegram that has no answer by then counts as failed and is tried again later. */
export const TELEGRAM_TIMEOUT_MS = 5_000

/** Whether the bot works: a token and the webhook secret. Without them `/telegram/link` answers 503. */
export function telegramReady(config: TelegramConfig): boolean {
  return config.token !== null && config.webhookSecret !== null
}

const SERVER = { uk: 'Це розмова з сервером LUNKO.', en: 'This is a conversation with the LUNKO server.' }
const NEVER = {
  uk: 'Ми ніколи не просимо сід-фразу, пароль чи гроші.',
  en: 'We never ask for your seed phrase, password or money.',
}

/** The bot's words in Ukrainian and English: the welcome, the wave that opened, and the rest in the same voice. */
export const TELEGRAM_TEXT = {
  welcome: {
    uk: `Привіт, я Lunko 🦎 Напишу тобі один раз — коли відкриється твоя хвиля. Передумав — /stop. ${SERVER.uk} ${NEVER.uk}`,
    en: `Hi, I'm Lunko 🦎 I'll message you once — when your wave opens. Changed your mind? /stop. ${SERVER.en} ${NEVER.en}`,
  },
  wave: {
    uk: `Твоя хвиля відкрилась. Встанови LUNKO і перенеси своє @ім'я Ключем імені. ${NEVER.uk}`,
    en: `Your wave is open. Install LUNKO and move your @name over with your Name Key. ${NEVER.en}`,
  },
  stale: {
    uk: `Це посилання вже не діє. Візьми нове на сторінці своєї броні: https://lunko.app ${SERVER.uk} ${NEVER.uk}`,
    en: `This link no longer works. Get a new one on your reservation page: https://lunko.app ${SERVER.en} ${NEVER.en}`,
  },
  noCode: {
    uk: `Щоб отримати одне повідомлення про свою хвилю, натисни Telegram на сторінці своєї броні: https://lunko.app ${SERVER.uk} ${NEVER.uk}`,
    en: `To get one message about your wave, press Telegram on your reservation page: https://lunko.app ${SERVER.en} ${NEVER.en}`,
  },
  stopped: {
    uk: `Готово: я більше не напишу, а цей чат забуто. ${SERVER.uk} ${NEVER.uk}`,
    en: `Done: I won't message you, and this chat is forgotten. ${SERVER.en} ${NEVER.en}`,
  },
  help: {
    uk: `Я надсилаю лише одне повідомлення — коли відкриється твоя хвиля. Зупинити — /stop. ${SERVER.uk} ${NEVER.uk}`,
    en: `I send just one message — when your wave opens. To stop it: /stop. ${SERVER.en} ${NEVER.en}`,
  },
} as const

/** The bot's profile, set by `npm run telegram:setup` (scripts/telegram-setup.ts). */
export const TELEGRAM_PROFILE = {
  description: {
    en: `I send one message when the wave of your LUNKO reservation opens, then forget this chat. Stop any time with /stop. ${SERVER.en} ${NEVER.en}`,
    uk: `Я надсилаю одне повідомлення, коли відкриється хвиля твоєї броні в LUNKO, і забуваю цей чат. Зупинити будь-коли — /stop. ${SERVER.uk} ${NEVER.uk}`,
  },
  shortDescription: {
    en: 'One message when your LUNKO wave opens. This is a conversation with the LUNKO server.',
    uk: 'Одне повідомлення, коли відкриється твоя хвиля LUNKO. Це розмова з сервером LUNKO.',
  },
  commands: {
    en: [{ command: 'stop', description: 'Stop the message and forget this chat' }],
    uk: [{ command: 'stop', description: 'Не надсилати повідомлення і забути чат' }],
  },
} as const

/** The language of a reply: the person's Telegram language when it is Ukrainian, else English. */
const localeOf = (languageCode: unknown): Locale =>
  typeof languageCode === 'string' && languageCode.toLowerCase().startsWith('uk') ? 'uk' : 'en'

/** Telegram ids are up to 52 bits: safe as a JavaScript number. */
const isChatId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value)

function secretMatches(given: unknown, expected: string): boolean {
  if (typeof given !== 'string') return false
  const a = Buffer.from(given)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export type SendResult =
  | { status: 'sent' }
  /** The person blocked the bot or the chat is gone: the message can never go out. */
  | { status: 'gone' }
  /**
   * No answer in time, a broken answer, or a server error: the message may have gone out. Never
   * sent twice, so it counts as sent and the chat is forgotten.
   */
  | { status: 'unsure' }
  /** It surely did not go out (no connection was made, or Telegram refused it): it may be tried again. */
  | { status: 'retry'; retryAfterSeconds: number | null }
  /** Telegram refuses the bot itself (401, 404: a revoked or wrong token): nobody's message is at fault. */
  | { status: 'paused' }

/** Errors that mean the request never reached Telegram, so nothing can have been delivered. */
const NOT_SENT = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
  'UND_ERR_CONNECT_TIMEOUT',
])

/** Whether a failed call never reached Telegram, so nothing can have been delivered. */
export function neverSent(error: unknown): boolean {
  const code = (error as { cause?: { code?: unknown } } | null)?.cause?.code
  return typeof code === 'string' && NOT_SENT.has(code)
}

type Fetch = typeof fetch

/** Sends one message. The token is part of the address only: never in a log line or an error. */
export async function sendTelegramMessage(
  config: TelegramConfig,
  chatId: number,
  text: string,
  fetchImpl: Fetch = fetch,
): Promise<SendResult> {
  if (!config.token) return { status: 'paused' }
  let response: Response
  try {
    response = await fetchImpl(`${config.apiBase}/bot${config.token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, link_preview_options: { is_disabled: true } }),
      signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
    })
  } catch (error) {
    // A timeout, or a connection lost mid-way, may still have delivered it.
    return neverSent(error) ? { status: 'retry', retryAfterSeconds: null } : { status: 'unsure' }
  }
  const answer = (await response.json().catch(() => null)) as {
    ok?: boolean
    description?: string
    parameters?: { retry_after?: number }
  } | null
  if (response.ok && answer?.ok === true) return { status: 'sent' }
  if (response.ok || response.status >= 500) return { status: 'unsure' }
  if (response.status === 429) {
    const after = answer?.parameters?.retry_after
    return { status: 'retry', retryAfterSeconds: typeof after === 'number' && after > 0 ? after : 1 }
  }
  if (response.status === 401 || response.status === 404) return { status: 'paused' }
  // 403: the bot was blocked, or the account is gone. 400 "chat not found": the chat no longer exists.
  if (response.status === 403) return { status: 'gone' }
  if (response.status === 400 && /chat not found|user is deactivated/i.test(answer?.description ?? '')) {
    return { status: 'gone' }
  }
  return { status: 'retry', retryAfterSeconds: null }
}

interface TelegramDeps {
  config: EdgeConfig
  reservations: ReservationStore
  /** One line per event: never a chat id, a code or anything a person wrote. */
  log: (line: string) => void
}

/** The webhook. It exists only while the bot has its token and secret. */
export function telegramRoutes(deps: TelegramDeps): Route[] {
  const { config, reservations } = deps
  const { webhookSecret } = config.telegram
  if (!telegramReady(config.telegram) || !webhookSecret) return []

  const reply = (chatId: number, text: string) => ({ method: 'sendMessage', chat_id: chatId, text })

  async function answer(req: IncomingMessage): Promise<Record<string, unknown>> {
    const update = (await readJsonBody(req, 64 * 1024)) as { message?: Record<string, unknown> } | null
    const message = update && typeof update === 'object' ? update.message : undefined
    const chat = message?.chat as { id?: unknown; type?: unknown } | undefined
    // Only private chats with text; anything else is acknowledged and dropped.
    if (!message || !chat || chat.type !== 'private' || !isChatId(chat.id) || typeof message.text !== 'string') {
      return {}
    }
    const chatId = chat.id
    const locale = localeOf((message.from as { language_code?: unknown } | undefined)?.language_code)
    const [command = '', argument = ''] = message.text.trim().split(/\s+/, 2)
    const name = command.toLowerCase().replace(/@[a-z0-9_]+$/i, '')
    if (name === '/start') {
      // While reservations are off the bot only lets go: /stop works, a start link connects nothing.
      if (!config.reservations.enabled) return reply(chatId, TELEGRAM_TEXT.stale[locale])
      if (!argument) return reply(chatId, TELEGRAM_TEXT.noCode[locale])
      if (!CODE_PATTERN.test(argument)) return reply(chatId, TELEGRAM_TEXT.stale[locale])
      const codeHash = codeHashOf(argument)
      const code = await reservations.code(codeHash)
      const language = code?.locale ?? locale
      const started = await reservations.telegramStart({ codeHash, chatId, consent: TELEGRAM_CONSENT })
      deps.log(`telegram start ${started}`)
      return reply(chatId, TELEGRAM_TEXT[started === 'connected' ? 'welcome' : 'stale'][language])
    }
    if (name === '/stop') {
      const stopped = await reservations.telegramStop(chatId)
      deps.log(`telegram stop ${stopped > 0 ? 'forgot' : 'none'}`)
      return reply(chatId, TELEGRAM_TEXT.stopped[locale])
    }
    return reply(chatId, TELEGRAM_TEXT.help[locale])
  }

  return [
    {
      method: 'POST',
      name: '/telegram/webhook',
      pattern: /^\/telegram\/webhook$/,
      handler: async ({ req, res }) => {
        if (!secretMatches(req.headers['x-telegram-bot-api-secret-token'], webhookSecret)) {
          throw new HttpError(401, 'unauthorized', 'unauthorized')
        }
        sendJson(res, 200, await answer(req))
      },
    },
  ]
}

export interface SetupStep {
  method: string
  ok: boolean
  /** For a profile check: whether the published text names our server. */
  note?: 'names our server' | 'does not name our server'
}

/** The line every description of the bot carries, in English or Ukrainian. */
const SERVER_LINE = /conversation with the LUNKO server|розмова з сервером LUNKO/i

/**
 * Points the bot at Edge: the webhook with its secret (messages only) and the one command, /stop, in
 * English and Ukrainian. The descriptions the operator published in BotFather stay as they are: by
 * default it only reads them and reports whether each says that a conversation with the bot is one
 * with our server; `profile: 'set'` (`--profile`) replaces them with TELEGRAM_PROFILE instead. Run
 * by the owner once the token is set (`npm run telegram:setup`). Reports method names and outcomes
 * only: never the token, the secret or Telegram's words.
 */
export async function setupTelegramBot(
  config: TelegramConfig,
  webhookUrl: string,
  options: { profile?: 'check' | 'set' } = {},
  fetchImpl: Fetch = fetch,
): Promise<{ steps: SetupStep[]; usernameMatches: boolean }> {
  if (!telegramReady(config) || !config.token || !config.webhookSecret) {
    throw new Error('TELEGRAM_BOT_TOKEN and TELEGRAM_WEBHOOK_SECRET are both needed')
  }
  const target = new URL(webhookUrl)
  const loopback = target.hostname === '127.0.0.1' || target.hostname === 'localhost'
  if (
    (target.protocol !== 'https:' && !(target.protocol === 'http:' && loopback)) ||
    target.pathname !== '/telegram/webhook'
  ) {
    throw new Error('the webhook address must be https://<edge host>/telegram/webhook')
  }
  const profile = options.profile ?? 'check'
  const calls: [string, Record<string, unknown>][] = [
    [
      'setWebhook',
      {
        url: target.href,
        secret_token: config.webhookSecret,
        allowed_updates: ['message'],
        drop_pending_updates: true,
        max_connections: 10,
      },
    ],
  ]
  if (profile === 'set') {
    calls.push(
      ['setMyDescription', { description: TELEGRAM_PROFILE.description.en }],
      ['setMyDescription', { description: TELEGRAM_PROFILE.description.uk, language_code: 'uk' }],
      ['setMyShortDescription', { short_description: TELEGRAM_PROFILE.shortDescription.en }],
      ['setMyShortDescription', { short_description: TELEGRAM_PROFILE.shortDescription.uk, language_code: 'uk' }],
    )
  }
  calls.push(
    ['setMyCommands', { commands: TELEGRAM_PROFILE.commands.en }],
    ['setMyCommands', { commands: TELEGRAM_PROFILE.commands.uk, language_code: 'uk' }],
  )
  if (profile === 'check') calls.push(['getMyDescription', {}], ['getMyShortDescription', {}])
  calls.push(['getMe', {}])
  const steps: SetupStep[] = []
  let usernameMatches = false
  for (const [method, body] of calls) {
    let ok = false
    let note: SetupStep['note']
    try {
      const response = await fetchImpl(`${config.apiBase}/bot${config.token}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(TELEGRAM_TIMEOUT_MS),
      })
      const answer = (await response.json().catch(() => null)) as {
        ok?: boolean
        result?: { username?: string; description?: string; short_description?: string }
      } | null
      ok = response.ok && answer?.ok === true
      if (method === 'getMe' && ok) {
        usernameMatches = answer?.result?.username?.toLowerCase() === config.username.toLowerCase()
      }
      if (ok && (method === 'getMyDescription' || method === 'getMyShortDescription')) {
        const text = answer?.result?.description ?? answer?.result?.short_description ?? ''
        ok = SERVER_LINE.test(text)
        note = ok ? 'names our server' : 'does not name our server'
      }
    } catch {
      ok = false
    }
    steps.push(note ? { method, ok, note } : { method, ok })
  }
  return { steps, usernameMatches }
}
