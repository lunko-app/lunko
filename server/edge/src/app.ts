import type { IncomingMessage, ServerResponse } from 'node:http'

import { checkChallenge, checkSignature, createChallenge, keySubject, parsePublicKey, SIGNED_MESSAGE } from './auth.ts'
import { CoinGeckoClient, isSolanaAddress, parseList, PATTERNS, type Fetch } from './coingecko.ts'
import type { EdgeConfig } from './config.ts'
import { clientIp, HttpError, readJsonBody, readJsonBodyWithRaw, sendJson, sendJsonBytes } from './http.ts'
import { TtlCache } from './cache.ts'
import { RateLimiter } from './rate-limit.ts'
import { createPostgresNameStore, isReserved, MemoryNameStore, parseHandle, type NameStore } from './names.ts'
import { parseCluster, RpcProxy } from './rpc.ts'
import { createWalletChallenge, verifyWalletSignIn, type WalletSignIn } from './siws.ts'
import { findGenesisTokens, holdsToken, isWalletAddress, primarySkrName, SolanaReader } from './solana-identity.ts'
import { createPostgresWalletStore, MemoryWalletStore, type WalletStore } from './wallets.ts'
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
  names?: NameStore
  wallets?: WalletStore
}

/** What mainnet says about a bound wallet, cached for a minute: badges are checked at every display (H-07). */
interface SeekerFacts {
  holdsToken: boolean
  skr: string | null
}

const SEEKER_FACTS_TTL_MS = 60_000

/** The proof a request carries: a device key and its signature over a fresh challenge. */
interface SignedBody {
  publicKey?: unknown
  nonce?: unknown
  signature?: unknown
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
  const names =
    deps.names ?? (config.names.databaseUrl ? createPostgresNameStore(config.names.databaseUrl) : new MemoryNameStore())
  const wallets =
    deps.wallets ??
    (config.names.databaseUrl ? createPostgresWalletStore(config.names.databaseUrl) : new MemoryWalletStore(now))
  const mainnet = new SolanaReader(config.rpc.mainnet, deps.fetchImpl)
  const seekerFacts = new TtlCache<SeekerFacts>(5000, now)
  const nowSeconds = () => Math.floor(now() / 1000)

  /** Checks the challenge and the signature over `message(nonce)`; returns the device key. */
  function signedKey(body: SignedBody, message: (nonce: string) => string): { publicKey: Buffer; hex: string } {
    const nonce = checkChallenge(body.nonce, config.auth.challengeSecret, now())
    const publicKey = parsePublicKey(body.publicKey)
    checkSignature(publicKey, message(nonce), body.signature)
    return { publicKey, hex: publicKey.toString('hex') }
  }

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
          names: { store: names.kind },
          wallets: { store: wallets.kind, mainnetCalls: mainnet.calls },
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
      method: 'POST',
      name: '/auth/challenge',
      pattern: /^\/auth\/challenge$/,
      handler: async ({ res }) => sendJson(res, 200, createChallenge(config.auth.challengeSecret, now())),
    },
    {
      method: 'GET',
      name: '/names/:handle',
      pattern: /^\/names\/([^/]{1,64})$/,
      handler: async ({ res, params }) => {
        const handle = parseHandle(params[0])
        if (isReserved(handle)) return sendJson(res, 200, { handle, available: false, reason: 'reserved' })
        const taken = await names.isTaken(handle)
        sendJson(res, 200, taken ? { handle, available: false, reason: 'taken' } : { handle, available: true })
      },
    },
    {
      method: 'POST',
      name: '/names',
      pattern: /^\/names$/,
      handler: async ({ req, res }) => {
        const body = (await readJsonBody(req, 2048)) as SignedBody & { handle?: unknown }
        const handle = parseHandle(body.handle)
        const { publicKey, hex } = signedKey(body, (nonce) => SIGNED_MESSAGE.nameClaim(handle, nonce))
        // Reserved names are kept for our own services (the demo bot's `mia_demo`).
        if (isReserved(handle) && !config.auth.serviceKeys.has(hex)) {
          throw new HttpError(409, 'reserved', 'this name is reserved')
        }
        const result = await names.claim(handle, keySubject(publicKey))
        if (result.status === 'taken') throw new HttpError(409, 'taken', 'this name is taken')
        if (result.status === 'key_has_name') {
          return sendJson(res, 409, {
            error: 'key_has_name',
            message: 'this key already has a name',
            handle: result.handle,
          })
        }
        sendJson(res, result.status === 'claimed' ? 201 : 200, { handle: result.handle, status: result.status })
      },
    },
    {
      method: 'GET',
      name: '/names/:handle/wallet',
      pattern: /^\/names\/([^/]{1,64})\/wallet$/,
      handler: async ({ res, params, url }) => {
        // Answers only "is this the address @name bound?", never the address itself (IDENTITY, step 5).
        const handle = parseHandle(params[0])
        const address = url.searchParams.get('address')
        if (!isWalletAddress(address)) throw new HttpError(400, 'invalid_address', 'address: a Solana address')
        const subject = await names.ownerOf(handle)
        const binding = subject ? await wallets.get(subject) : null
        sendJson(res, 200, { handle, bound: binding?.address === address })
      },
    },
    {
      method: 'GET',
      name: '/names/:handle/seeker',
      pattern: /^\/names\/([^/]{1,64})\/seeker$/,
      handler: async ({ res, params }) => {
        const handle = parseHandle(params[0])
        const subject = await names.ownerOf(handle)
        const binding = subject ? await wallets.get(subject) : null
        // Shown only after the person's own tap, and only while mainnet still agrees (H-07).
        if (!subject || !binding?.sgtMint) return sendJson(res, 200, { handle, seeker: false, skr: null })
        const mint = binding.sgtMint
        const facts = await seekerFacts.get(`${binding.address}|${mint}`, SEEKER_FACTS_TTL_MS, async () => {
          const held = await holdsToken(mainnet, binding.address, mint)
          return { holdsToken: held, skr: held ? await primarySkrName(mainnet, binding.address, nowSeconds()) : null }
        })
        if (!facts.value.holdsToken) {
          // The token left the wallet: the badge goes, and the mint is free for its new holder.
          await wallets.hideBadge(subject)
          return sendJson(res, 200, { handle, seeker: false, skr: null })
        }
        sendJson(res, 200, {
          handle,
          seeker: true,
          skr: facts.value.skr,
          checkedAt: new Date(facts.storedAt).toISOString(),
        })
      },
    },
    {
      method: 'POST',
      name: '/wallet/challenge',
      pattern: /^\/wallet\/challenge$/,
      handler: async ({ res }) =>
        sendJson(res, 200, createWalletChallenge(config.auth.challengeSecret, config.wallet.signIn, now())),
    },
    {
      method: 'POST',
      name: '/wallet/bind',
      pattern: /^\/wallet\/bind$/,
      handler: async ({ req, res }) => {
        const body = (await readJsonBody(req, 4096)) as { publicKey?: unknown; signature?: unknown; wallet?: unknown }
        const wallet = (body.wallet && typeof body.wallet === 'object' ? body.wallet : {}) as WalletSignIn
        const signIn = verifyWalletSignIn(wallet, config.auth.challengeSecret, config.wallet.signIn, now())
        // The device signs over the same nonce, so the wallet and the account both agree to this binding.
        const publicKey = parsePublicKey(body.publicKey)
        checkSignature(publicKey, SIGNED_MESSAGE.walletBind(signIn.address, signIn.nonce), body.signature)
        const subject = keySubject(publicKey)
        if (!config.auth.serviceKeys.has(publicKey.toString('hex')) && (await names.nameOf(subject)) === null) {
          throw new HttpError(403, 'no_name', 'claim a @name first')
        }
        if (!(await wallets.spendNonce(signIn.nonce, signIn.nonceExpiresAt))) {
          throw new HttpError(409, 'nonce_used', 'this sign-in was used already; start again')
        }
        const binding = await wallets.bind(subject, signIn.address)
        sendJson(res, 200, {
          address: binding.address,
          boundAt: binding.boundAt,
          seekerBadge: binding.sgtMint !== null,
        })
      },
    },
    {
      method: 'POST',
      name: '/wallet/unbind',
      pattern: /^\/wallet\/unbind$/,
      handler: async ({ req, res }) => {
        const body = (await readJsonBody(req, 2048)) as SignedBody
        const { publicKey } = signedKey(body, SIGNED_MESSAGE.walletUnbind)
        sendJson(res, 200, { unbound: await wallets.unbind(keySubject(publicKey)) })
      },
    },
    {
      method: 'POST',
      name: '/wallet/seeker-badge',
      pattern: /^\/wallet\/seeker-badge$/,
      handler: async ({ req, res }) => {
        const body = (await readJsonBody(req, 2048)) as SignedBody & { show?: unknown }
        if (typeof body.show !== 'boolean') throw new HttpError(400, 'invalid_show', 'show: true or false')
        const show = body.show
        const { publicKey } = signedKey(body, (nonce) => SIGNED_MESSAGE.seekerBadge(show, nonce))
        const subject = keySubject(publicKey)
        const binding = await wallets.get(subject)
        if (!binding) throw new HttpError(409, 'no_wallet', 'link a wallet first')
        if (!show) {
          await wallets.hideBadge(subject)
          return sendJson(res, 200, { seeker: false, skr: null })
        }
        const mints = await findGenesisTokens(mainnet, binding.address)
        if (mints.length === 0) return sendJson(res, 200, { seeker: false, skr: null, reason: 'no_token' })
        let shown = false
        for (const mint of mints) {
          if ((await wallets.showBadge(subject, mint)) === 'shown') {
            shown = true
            break
          }
        }
        // One Genesis Token shows a badge on one account only (FINANCE, check 3).
        if (!shown)
          throw new HttpError(409, 'token_in_use', 'this Genesis Token already shows a badge on another account')
        const skr = await primarySkrName(mainnet, binding.address, nowSeconds())
        sendJson(res, 200, { seeker: true, skr, checkedAt: new Date(now()).toISOString() })
      },
    },
    {
      method: 'POST',
      name: '/auth/messaging-token',
      pattern: /^\/auth\/messaging-token$/,
      handler: async ({ req, res }) => {
        const body = (await readJsonBody(req, 2048)) as SignedBody
        const { publicKey, hex } = signedKey(body, SIGNED_MESSAGE.messagingToken)
        const subject = keySubject(publicKey)
        // Messaging is for accounts: a device key with a @name, or one of our own services.
        if (!config.auth.serviceKeys.has(hex) && (await names.nameOf(subject)) === null) {
          throw new HttpError(403, 'no_name', 'claim a @name first')
        }
        sendJson(res, 200, await tokens.issue(subject))
      },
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
      if (!limiter.take(clientIp(req, config.trustProxy))) throw new HttpError(429, 'rate_limited', 'too many requests')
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

  return { handle, tokens, market, rpc, spr, names }
}
