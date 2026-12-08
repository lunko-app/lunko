// Mia's health, for the uptime check (server/uptime/check.mjs). GET /health answers 200 while her
// message stream is open and 503 while it is not; it says whether she asks for real money and, when
// she does, whether her SOL still pays a day of refunds ('low' is the sign to top it up). Never her
// address, her balance or anything about a conversation, and no request is logged.
//
// On Fly the port is MIA_HEALTH_PORT (deploy/mia.fly.toml); without it no server starts.

import { createServer, type Server } from 'node:http'

export type Funds = 'ok' | 'low' | 'unknown'

export interface HealthBody {
  status: 'ok' | 'down'
  realMoney: 'on' | 'off'
  funds?: Funds
}

/** The chain is asked this often, whatever calls /health and however often. */
export const FUNDS_EVERY_MS = 5 * 60 * 1000

export function healthAnswer(state: { streaming: boolean; realMoney: boolean; funds: Funds }): {
  code: number
  body: HealthBody
} {
  const body: HealthBody = { realMoney: state.realMoney ? 'on' : 'off', status: state.streaming ? 'ok' : 'down' }
  if (state.realMoney) body.funds = state.funds
  return { body, code: state.streaming ? 200 : 503 }
}

/**
 * The last word on her funds, read by refresh() on a timer, so that /health answers at once and
 * a caller cannot make her ask the chain. 'unknown' until the first answer, and after a failed one.
 */
export function fundsWatch(read: () => Promise<'ok' | 'low'>) {
  let current: Funds = 'unknown'
  let running: Promise<void> | null = null
  return {
    current: (): Funds => current,
    /** One read at a time; a call during a read waits for it. */
    refresh(): Promise<void> {
      running ??= read()
        .then(
          (value) => {
            current = value
          },
          () => {
            current = 'unknown'
          },
        )
        .finally(() => {
          running = null
        })
      return running
    },
  }
}

/** GET (or HEAD) /health on `port`; anything else is a 404. A server that cannot start is logged, not fatal. */
export function serveHealth(
  port: number,
  answer: () => { code: number; body: HealthBody },
  log: (line: string) => void,
): Server {
  const server = createServer((request, response) => {
    const path = (request.url ?? '').split('?')[0]
    if ((request.method !== 'GET' && request.method !== 'HEAD') || path !== '/health') {
      response.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end()
      return
    }
    const { body, code } = answer()
    response.writeHead(code, { 'cache-control': 'no-store', 'content-type': 'application/json' })
    response.end(request.method === 'HEAD' ? undefined : JSON.stringify(body))
  })
  server.headersTimeout = 10_000
  server.requestTimeout = 10_000
  server.on('error', (error: NodeJS.ErrnoException) => log(`Health check off: ${error.code ?? error.name}`))
  server.listen(port, '0.0.0.0')
  return server
}
