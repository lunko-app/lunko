import type { IncomingMessage, ServerResponse } from 'node:http'

import { CoinGeckoClient, isSolanaAddress, parseList, PATTERNS, type Fetch } from './coingecko.ts'
import type { EdgeConfig } from './config.ts'
import { clientIp, HttpError, readJsonBody, readJsonBodyWithRaw, sendJson, sendJsonBytes } from './http.ts'
import { RateLimiter } from './rate-limit.ts'
import { parseCluster, RpcProxy } from './rpc.ts'
import { parseSprCluster, SprProxy } from './spr.ts'
import { createTokenIssuer } from './xmtp-tokens.ts'

export const VERSION = '0.1.0'

type Handler = (ctx: { req: IncomingMessage; res: ServerResponse; url: URL; params: string[] }) => Promise<void>

interface Route {
  method: 'GET' | 'POST'
  /** Route template used in logs, so that addresses never reach a log line. */
  name: string
  pattern: RegExp
  handler: Handler
}

export interface EdgeDeps {
  fetchImpl?: Fetch
  log?: (line: string) => void
  now?: () => number
}

export function createEdgeApp(config: EdgeConfig, deps: EdgeDeps = {}) {
  const now = deps.now ?? Date.now
  const log = deps.log ?? ((line: string) => console.log(line))
  const startedAt = now()
  const market = new CoinGeckoClient(config.coingecko, deps.fetchImpl)
  const rpc = new RpcProxy(config.rpc, deps.fetchImpl)
  const spr = new SprProxy(config.spr, deps.fetchImpl, log)
  const tokens = createTokenIssuer(config.xmtpTokens, now)
  const limiter = new RateLimiter(config.rateLimitPerMinute, 60_000, now)

  const routes: Route[] = [
    {
      method: 'GET',
      name: '/health',
      pattern: /^\/health$/,
      handler: async ({ res }) =>
        sendJson(res, 200, {
          status: 'ok',
          version: VERSION,
          uptimeSeconds: Math.round((now() - startedAt) / 1000),
          marketData: { plan: config.coingecko.plan, cacheEntries: market.cache.size, cacheHits: market.cache.hits },
          rpc: { calls: rpc.calls, failures: rpc.failures },
          privateRings: { configured: spr.configured, calls: spr.calls, failures: spr.failures },
          messagingTokens: { kid: tokens.kid, devIssuance: config.xmtpTokens.devIssuance },
        }),
    },
    {
      method: 'GET',
      name: '/market/global',
      pattern: /^\/market\/global$/,
      handler: async ({ res }) => sendJson(res, 200, await market.global()),
    },
    {
      method: 'GET',
      name: '/market/price',
      pattern: /^\/market\/price$/,
      handler: async ({ res, url }) => {
        const ids = parseList(url.searchParams.get('ids'), PATTERNS.COIN_ID, 25)
        const vs = parseList(url.searchParams.get('vs') ?? 'usd', PATTERNS.VS_CURRENCY, 5)
        if (!ids || !vs)
          throw new HttpError(400, 'invalid_query', 'ids (1–25 coin ids) and vs (1–5 currencies) are required')
        sendJson(res, 200, await market.simplePrice(ids, vs))
      },
    },
    {
      method: 'GET',
      name: '/market/token/solana/:address',
      pattern: /^\/market\/token\/solana\/([^/]+)$/,
      handler: async ({ res, params }) => {
        const address = params[0] ?? ''
        if (!isSolanaAddress(address)) throw new HttpError(400, 'invalid_address', 'not a Solana address')
        sendJson(res, 200, await market.solanaToken(address))
      },
    },
    {
      method: 'GET',
      name: '/market/token/solana/:address/info',
      pattern: /^\/market\/token\/solana\/([^/]+)\/info$/,
      handler: async ({ res, params }) => {
        const address = params[0] ?? ''
        if (!isSolanaAddress(address)) throw new HttpError(400, 'invalid_address', 'not a Solana address')
        sendJson(res, 200, await market.solanaTokenInfo(address))
      },
    },
    {
      method: 'POST',
      name: '/rpc/:cluster',
      pattern: /^\/rpc\/([a-z]+)$/,
      handler: async ({ req, res, params }) => {
        const cluster = parseCluster(params[0])
        sendJson(res, 200, await rpc.forward(cluster, await readJsonBody(req)))
      },
    },
    {
      method: 'POST',
      name: '/spr/:cluster/rpc',
      pattern: /^\/spr\/([a-z]+)\/rpc$/,
      handler: async ({ req, res, params }) => {
        const cluster = parseSprCluster(params[0])
        const { json, raw } = await readJsonBodyWithRaw(req)
        const answer = await spr.rpc(cluster, json, raw)
        sendJsonBytes(res, answer.status, answer.body)
      },
    },
    {
      method: 'POST',
      name: '/spr/:cluster/indexer/:method',
      pattern: /^\/spr\/([a-z]+)\/indexer\/([A-Za-z]{1,64})$/,
      handler: async ({ req, res, params }) => {
        const cluster = parseSprCluster(params[0])
        const { json, raw } = await readJsonBodyWithRaw(req)
        const answer = await spr.indexer(cluster, params[1] ?? '', json, raw)
        sendJsonBytes(res, answer.status, answer.body)
      },
    },
    {
      method: 'GET',
      name: '/spr/keys/proving-keys/:set/:file',
      pattern: /^\/spr\/keys\/proving-keys\/([0-9a-f]{16})\/([a-z0-9_]{1,64}\.zopro)$/,
      handler: async ({ req, res, params }) => spr.provingKey(params[0] ?? '', params[1] ?? '', req.headers.range, res),
    },
    {
      method: 'GET',
      name: '/.well-known/jwks.json',
      pattern: /^\/\.well-known\/jwks\.json$/,
      handler: async ({ res }) => sendJson(res, 200, await tokens.jwks(), { 'cache-control': 'public, max-age=300' }),
    },
    {
      method: 'POST',
      name: '/dev/xmtp-token',
      pattern: /^\/dev\/xmtp-token$/,
      handler: async ({ req, res }) => {
        if (!config.xmtpTokens.devIssuance) throw new HttpError(404, 'not_found', 'no such route')
        const body = (await readJsonBody(req, 1024)) as { subject?: unknown }
        const subject = typeof body.subject === 'string' ? body.subject : ''
        if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(subject))
          throw new HttpError(400, 'invalid_subject', 'subject: 1–128 safe characters')
        sendJson(res, 200, await tokens.issue(subject))
      },
    },
  ]

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = now()
    const url = new URL(req.url ?? '/', 'http://edge.local')
    let routeName = 'unmatched'
    let status = 500
    try {
      if (!limiter.take(clientIp(req))) throw new HttpError(429, 'rate_limited', 'too many requests')
      const pathRoutes = routes.filter((route) => route.pattern.test(url.pathname))
      if (pathRoutes.length === 0) throw new HttpError(404, 'not_found', 'no such route')
      const route = pathRoutes.find((candidate) => candidate.method === req.method)
      if (!route) throw new HttpError(405, 'method_not_allowed', 'method not allowed')
      routeName = route.name
      const params = (route.pattern.exec(url.pathname) ?? []).slice(1)
      await route.handler({ req, res, url, params })
      status = res.statusCode
    } catch (error) {
      const httpError = error instanceof HttpError ? error : new HttpError(500, 'internal_error', 'internal error')
      status = httpError.status
      if (!res.headersSent) sendJson(res, status, { error: httpError.code, message: httpError.message })
      if (!(error instanceof HttpError))
        log(`error route=${routeName} ${error instanceof Error ? error.name : 'unknown'}`)
    } finally {
      log(`${req.method} ${routeName} ${status} ${now() - started}ms`)
    }
  }

  return { handle, tokens, market, rpc, spr }
}
