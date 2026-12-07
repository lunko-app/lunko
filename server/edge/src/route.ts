import type { IncomingMessage, ServerResponse } from 'node:http'

export type Handler = (ctx: { req: IncomingMessage; res: ServerResponse; url: URL; params: string[] }) => Promise<void>

export interface Route {
  method: 'GET' | 'POST'
  /** Route template used in logs, so that names, addresses and codes never reach a log line. */
  name: string
  pattern: RegExp
  handler: Handler
}
