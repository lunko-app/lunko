// A fake Telegram Bot API on a loopback port, for the bot tests: it records every call (method, token,
// body) and answers as Telegram does, or as Telegram does when it is unhappy.

import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'

/**
 * `down` answers 502 (it may have gone out), `reset` drops the connection, `hang` never answers,
 * `refused` is a 400 that surely did not deliver it, and `unauthorized` (401) and `no_bot` (404) are
 * what Telegram answers to a wrong or revoked token.
 */
export type TelegramMood =
  'ok' | 'blocked' | 'chat_not_found' | 'slow_down' | 'down' | 'reset' | 'hang' | 'refused' | 'unauthorized' | 'no_bot'

export interface TelegramCall {
  method: string
  token: string
  body: Record<string, unknown>
}

export interface FakeTelegram {
  /** The Bot API origin to put in TELEGRAM_API_URL. */
  url: string
  calls: TelegramCall[]
  /**
   * The bot's descriptions in the default language, as BotFather shows them: at first like the ones
   * the operator published (they name our server); `setMyDescription` without a language changes them.
   */
  profile: { description: string; shortDescription: string }
  /** How the next sendMessage calls are answered; `ok` again once the list runs out. */
  answerNext: (...moods: TelegramMood[]) => void
  /** Called on every sendMessage, before it is answered (a test moves its clock here). */
  onSend: (() => void) | undefined
  close: () => Promise<void>
}

export async function startFakeTelegram(): Promise<FakeTelegram> {
  const calls: TelegramCall[] = []
  const moods: TelegramMood[] = []
  const profile = {
    description:
      'One message when your LUNKO wave opens. A conversation with the bot is a conversation with the LUNKO server.',
    shortDescription: 'LUNKO · a conversation with the LUNKO server',
  }
  const fake = { onSend: undefined as (() => void) | undefined }
  const server: Server = createServer((req, res) => {
    let raw = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => {
      raw += chunk
    })
    req.on('end', () => {
      const match = /^\/bot([^/]+)\/(\w+)$/.exec(req.url ?? '')
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(body))
      }
      if (!match) return send(404, { ok: false, error_code: 404, description: 'Not Found' })
      const [, token = '', method = ''] = match
      const body = raw ? (JSON.parse(raw) as Record<string, unknown>) : {}
      calls.push({ method, token, body })
      if (method === 'sendMessage') fake.onSend?.()
      const mood = method === 'sendMessage' ? (moods.shift() ?? 'ok') : 'ok'
      switch (mood) {
        case 'reset':
          return void req.socket.destroy()
        case 'hang':
          return
        case 'refused':
          return send(400, { ok: false, error_code: 400, description: 'Bad Request: message text is empty' })
        case 'unauthorized':
          return send(401, { ok: false, error_code: 401, description: 'Unauthorized' })
        case 'no_bot':
          return send(404, { ok: false, error_code: 404, description: 'Not Found' })
        case 'blocked':
          return send(403, { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' })
        case 'chat_not_found':
          return send(400, { ok: false, error_code: 400, description: 'Bad Request: chat not found' })
        case 'slow_down':
          return send(429, {
            ok: false,
            error_code: 429,
            description: 'Too Many Requests: retry after 3',
            parameters: { retry_after: 3 },
          })
        case 'down':
          return send(502, { ok: false, error_code: 502, description: 'Bad Gateway' })
        case 'ok':
          if (method === 'getMe')
            return send(200, { ok: true, result: { id: 1, is_bot: true, username: 'LunkoApp_bot' } })
          if (method === 'getMyDescription')
            return send(200, { ok: true, result: { description: profile.description } })
          if (method === 'getMyShortDescription') {
            return send(200, { ok: true, result: { short_description: profile.shortDescription } })
          }
          if (method === 'setMyDescription' && !body.language_code) profile.description = String(body.description ?? '')
          if (method === 'setMyShortDescription' && !body.language_code) {
            profile.shortDescription = String(body.short_description ?? '')
          }
          return send(200, { ok: true, result: method === 'sendMessage' ? { message_id: calls.length } : true })
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    calls,
    profile,
    answerNext: (...next) => moods.push(...next),
    get onSend() {
      return fake.onSend
    },
    set onSend(handler) {
      fake.onSend = handler
    },
    close: () =>
      new Promise<void>((resolve) => {
        // A hung request would keep the server open.
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}
