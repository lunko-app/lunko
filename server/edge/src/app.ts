import { createHash, timingSafeEqual } from 'node:crypto'
import type { IncomingMessage, ServerResponse } from 'node:http'

import { createAccountStore, type AccountStore } from './accounts.ts'
import { AiGateway, parseExplainRequest } from './ai.ts'
import {
  challengeExpiresAt,
  checkChallenge,
  checkSignature,
  createChallenge,
  keySubject,
  parsePublicKey,
  SIGNED_MESSAGE,
} from './auth.ts'
import {
  CoinGeckoClient,
  isSolanaAddress,
  MAX_POOLS_PER_REQUEST,
  parseHoldersChartDays,
  parseList,
  parseSolanaAddresses,
  PATTERNS,
  type Fetch,
} from './coingecko.ts'
import type { EdgeConfig } from './config.ts'
import { DflowClient, parseOrderRequest, parseOrderStatusRequest, parseSignedTransaction } from './dflow.ts'
import { deviceRoutes, recoveryProof } from './device-routes.ts'
import { createPostgresDeviceStore, MemoryDeviceStore, type DeviceStore } from './devices.ts'
import {
  allowSharedCache,
  clientIp,
  HttpError,
  readJsonBody,
  readJsonBodyExact,
  sendImage,
  sendJson,
  sendJsonBytes,
} from './http.ts'
import type { StockMatch } from './dflow.ts'
import { TtlCache } from './cache.ts'
import { fetchLogo, logoSource } from './logos.ts'
import { createPostgresInboxStore, inboxMark, MemoryInboxStore, type InboxStore } from './inboxes.ts'
import {
  MarketScreen,
  parseCoinChartDays,
  parseCoinOhlcDays,
  parseCoinId,
  parseListQuery,
  parseSearchQuery,
  parseTokenChartRange,
} from './market.ts'
import {
  createFeedbackStore,
  dayOf,
  FEEDBACK_MAX_BYTES,
  feedbackCounter,
  feedbackReady,
  type FeedbackStore,
  forwardFeedback,
  parseFeedback,
  sendOperatorText,
} from './feedback.ts'
import { placeOf, stockTradingAt, stockTradingRefused } from './geo.ts'
import { RateLimiter, type LimitKey } from './rate-limit.ts'
import { createReportStore, parseReport, REPORT_KEEP_MS, REPORT_MAX_BYTES, type ReportStore } from './reports.ts'
import { createPostgresNameStore, MemoryNameStore, parseHandle, type NameStore } from './names.ts'
import {
  accountFindLimit,
  createFindableStore,
  nameFindCounters,
  onlyFields,
  type FindableStore,
} from './name-lookup.ts'
import { admitCount, giveBack, networkCounters, secondsToMidnight } from './network-limits.ts'
import { limitKeys } from './network.ts'
import { createOperatorStore, operatorRoutes, TrafficClient, type OperatorStore } from './operator.ts'
import { wakeSender } from './notification-provider.ts'
import { notificationRoutes } from './notification-routes.ts'
import { postgresWakes } from './notification-store.ts'
import type { Database } from './postgres.ts'
import {
  createPostgresProbeMarks,
  MemoryProbeMarks,
  probeMarkIds,
  readProbeStatus,
  runProbe,
  type ProbeMarks,
  type ProbeResult,
  type ProbeStatus,
  type ProbeStoreAlerts,
} from './probe.ts'
import { registryRoutes, skrHoldOn } from './reservation-routes.ts'
import { createPostgresReservationStore, MemoryReservationStore, type ReservationStore } from './reservations.ts'
import type { Route } from './route.ts'
import { parseCluster, requestCount, RpcProxy, validateRpcBody } from './rpc.ts'
import { createWalletChallenge, verifyWalletSignIn, type WalletSignIn } from './siws.ts'
import { findGenesisTokens, holdsToken, isWalletAddress, primarySkrName, SolanaReader } from './solana-identity.ts'
import { createPostgresWalletStore, MemoryWalletStore, type WalletStore } from './wallets.ts'
import { parseSprCluster, SprProxy } from './spr.ts'
import { runSweep, type SweepReport } from './sweep.ts'
import { telegramReady, telegramRoutes } from './telegram.ts'
import { inboxIdOf, parseInboxId, signerAddress } from './xmtp-identity.ts'
import { createTokenIssuer } from './xmtp-tokens.ts'

export const VERSION = '0.3.19'

/**
 * "Is this inbox @handle's?" per account (a device key with a @name, or a service key), on top of the
 * per-address limit: a minute, and a day from the account's first check. Counted in memory per instance.
 * Without a limit, one known inbox would find its @name by trying every name.
 */
export const INBOX_CHECKS_PER_MINUTE = 30
export const INBOX_CHECKS_PER_DAY = 300

/**
 * Searches by exact @name one account makes in a minute, in memory per instance, before its daily limit
 * in the registry (README «Search by @name»): a burst never reaches the database.
 */
export const NAME_FINDS_PER_MINUTE = 10

export interface EdgeDeps {
  fetchImpl?: Fetch
  log?: (line: string) => void
  now?: () => number
  names?: NameStore
  reservations?: ReservationStore
  wallets?: WalletStore
  inboxes?: InboxStore
  /** The devices of accounts and their recovery keys (src/devices.ts); read only with `DEVICES=on`. */
  devices?: DeviceStore
  notifications?: Pick<Parameters<typeof notificationRoutes>[0], 'store' | 'send' | 'client'>
  /** The switch «Findable by handle»; by default over the stores above. */
  findable?: FindableStore
  /** The operator panel's figures; by default read from the stores above. */
  operator?: OperatorStore
  /** Account deletion; by default over the stores above. */
  accounts?: AccountStore
  /** Reports; by default beside the stores above. */
  reports?: ReportStore
  /** The feedback counters; by default in the same database, or in memory without one. */
  feedback?: FeedbackStore
  /** The watcher's marks (src/probe.ts); by default in the same database, or in memory without one. */
  probeMarks?: ProbeMarks
}

/** What mainnet says about a bound wallet, cached for a minute: badges are checked at every display. */
interface SeekerFacts {
  holdsToken: boolean
  skr: string | null
}

const SEEKER_FACTS_TTL_MS = 60_000

/** The routes that exist only while reservations are switched on (`config.reservations.enabled`). */
const RESERVATION_ROUTE = /^\/(reservations|seeker|cards|telegram|cron)(\/|$)/
/**
 * …but for these, which stay while reservations are off: a person can always delete a reservation and
 * turn the Telegram message off (`/stop` in the bot too), the app can ask for a `.skr` challenge to
 * claim a held name (`for.kind: 'device'`), and the sweep keeps the retention terms.
 * The passkey challenge answers only for deleting and for Telegram then.
 */
const ALWAYS_ROUTE =
  /^\/(reservations\/delete|reservations\/passkey\/challenge|seeker\/challenge|telegram\/unlink|telegram\/webhook|cron\/sweep|cron\/probe)$/
/**
 * Routes called by Telegram and the scheduler: each checks its own shared secret first, and their
 * callers share a few addresses, so the per-address limit would only slow them down.
 */
const SECRET_ROUTE = /^\/(telegram\/webhook|cron\/sweep|cron\/probe)$/
/**
 * The routes of signing in and of the account itself: a device challenge, the messaging token, a new
 * @name, binding or unbinding an inbox or a wallet, finding a person by @name, the Seeker badge, deleting
 * the account, a report and a feedback. None of them asks a market or swap provider. A few read Solana
 * mainnet: `/names/check` for a `.skr` name during the hold (each name's answer kept ten minutes),
 * `/names/seeker` for a badge (kept a minute per wallet), and, uncached but behind a signature and a
 * single-use challenge, `/wallet/seeker-badge` and the `.skr` owner check of a claim. Each lookup past
 * Edge's copy also counts once in the limit every Solana provider call shares (`takeSolana`), however
 * many reads it makes; a claim of a held `.skr` name looks up twice (the hold, then the owner) and
 * counts twice. The routes count per network in a limit
 * of their own, the same size as the general one, so a burst of other requests from the same network
 * never starves them, and they never take from what those requests have.
 */
export const SIGN_IN_PATHS: ReadonlySet<string> = new Set([
  '/auth/challenge',
  '/auth/messaging-token',
  '/names',
  '/names/check',
  '/names/pow',
  '/inbox/bind',
  '/wallet/challenge',
  '/wallet/bind',
  '/seeker/challenge',
  '/names/inbox',
  '/names/find',
  '/names/findable',
  '/names/seeker',
  '/names/wallet',
  '/wallet/unbind',
  '/wallet/seeker-badge',
  '/account/delete',
  '/reports',
  '/feedback',
])

/**
 * Market data, Solana RPC and the private rings' calls: the app's reads, often in bursts. They count per
 * network in a limit of their own, the same size as the general one, so a burst of them never starves a
 * swap or an account route, and a batch of RPC calls takes from it alone.
 */
export const READ_ROUTE = /^\/(market|rpc|spr)\//

/** How long the CDN may keep a successful answer, and serve it stale while it fetches a new one. */
interface CdnPolicy {
  sMaxAge: number
  staleWhileRevalidate: number
}

/** Prices and a token's live figures: a few seconds old at most. */
const LIVE: CdnPolicy = { sMaxAge: 10, staleWhileRevalidate: 20 }
/** Lists, search and a coin's page. */
const LISTS: CdnPolicy = { sMaxAge: 30, staleWhileRevalidate: 60 }
/** Charts and history. */
const HISTORY: CdnPolicy = { sMaxAge: 60, staleWhileRevalidate: 300 }
/** Token logos: a picture at an address changes rarely, and a CDN copy spares the image host and Edge. */
const IMAGES: CdnPolicy = { sMaxAge: 86_400, staleWhileRevalidate: 604_800 }
/** The watcher's coarse answer: it changes at most every few minutes. */
const WATCH: CdnPolicy = { sMaxAge: 60, staleWhileRevalidate: 60 }

/**
 * The GET routes whose successful (200) answers the CDN may keep, by route name. Each is public
 * market data, the same for every caller, and depends on nothing in the request but its path, its
 * query and its `Origin` (sent in `vary`); every answer carries its own `asOf` from the server. A route
 * missing here, every error and every other method stay `no-store`.
 */
export const CDN_CACHE: Readonly<Record<string, CdnPolicy>> = {
  '/market/global': LIVE,
  '/market/price': LIVE,
  '/market/token/solana/:address': LIVE,
  '/market/token/solana/:address/info': LIVE,
  '/market/token/solana/:address/pools': LIVE,
  '/market/token/solana/:address/holders': LIVE,
  '/market/pools/solana/multi': LIVE,
  '/market/pools/solana/:address/trades': LIVE,
  '/market/list': LISTS,
  '/market/trending': LISTS,
  '/market/search': LISTS,
  '/market/coin/:id': LISTS,
  '/swap/equities': LISTS,
  '/health/upstream': WATCH,
  '/market/coin/:id/chart': HISTORY,
  '/market/coin/:id/ohlc': HISTORY,
  '/market/token/solana/:address/chart': HISTORY,
  '/market/token/solana/:address/holders-chart': HISTORY,
  '/logo': IMAGES,
}

export function cdnCacheControl(policy: CdnPolicy): string {
  return `public, max-age=0, s-maxage=${policy.sMaxAge}, stale-while-revalidate=${policy.staleWhileRevalidate}`
}

/** Whether `req` carries `Authorization: Bearer <secret>`, compared in constant time. */
function bearerMatches(req: IncomingMessage, secret: string | null): boolean {
  if (!secret) return false
  const given = Buffer.from(req.headers.authorization ?? '')
  const expected = Buffer.from(`Bearer ${secret}`)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

/** The parts of the sweep, in the order they run. */
type SweepPart = 'notifications' | 'reports' | 'feedback' | 'holds' | 'reservations' | 'offers'

/** What the reservation part counts when it failed: nothing. */
const NOTHING_SWEPT: SweepReport = {
  opened: 0,
  lapsed: 0,
  purged: 0,
  telegram: { sent: 0, gone: 0, unsure: 0, retried: 0, dropped: 0, paused: false, stopped: false },
}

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
  const market = new CoinGeckoClient(config.coingecko, deps.fetchImpl, now)
  const dflow = new DflowClient(config.dflow, deps.fetchImpl, now)
  const screen = new MarketScreen(market, dflow)
  const rpc = new RpcProxy(config.rpc, deps.fetchImpl, now)
  const spr = new SprProxy(config.spr, deps.fetchImpl, log)
  const ai = new AiGateway(config.ai, deps.fetchImpl, log, now)
  const tokens = createTokenIssuer(config.xmtpTokens, now)
  const limiter = new RateLimiter(config.rateLimitPerMinute, 60_000, now)
  const signInLimiter = new RateLimiter(config.rateLimitPerMinute, 60_000, now)
  const readLimiter = new RateLimiter(config.rateLimitPerMinute, 60_000, now)
  /**
   * Every call to the Solana providers (Helius, and the RPC endpoints behind `/rpc`), whichever route
   * and network, counts here per client network: each item of `/rpc/:cluster` and `/spr/:cluster/rpc`
   * that goes to the provider (not an answer from Edge's cache, not one joining a call on its way, not a
   * signed transaction), each `/spr/:cluster/indexer` call, and once each lookup of a `.skr` name or the
   * Seeker badge past Edge's copy, however many reads it makes. One network makes at most
   * `RATE_LIMIT_PER_MINUTE` counted calls a minute per instance, however they spread over the limits
   * above. A signed transaction counts only in the read limit, so reads never hold back a payment.
   */
  const solanaLimiter = new RateLimiter(config.rateLimitPerMinute, 60_000, now)
  const aiLimiter = new RateLimiter(config.ai.ratePerMinute, 60_000, now)
  // One registry for every store; its certificate is checked when its CA is given (src/postgres.ts).
  const database: Database | undefined = config.names.databaseUrl
    ? { url: config.names.databaseUrl, ca: config.names.databaseCa ?? null }
    : undefined
  const names = deps.names ?? (database ? createPostgresNameStore(database) : new MemoryNameStore(now))
  const reservations = deps.reservations ?? createReservationStore(database, names, now)
  const wallets = deps.wallets ?? (database ? createPostgresWalletStore(database, now) : new MemoryWalletStore(now))
  const inboxes = deps.inboxes ?? (database ? createPostgresInboxStore(database, now) : new MemoryInboxStore(now))
  if (config.notifications && (!database || !config.devices.enabled))
    throw new Error('Notifications require the device registry')
  const wakes =
    deps.notifications ??
    (database && config.notifications
      ? {
          store: postgresWakes(database),
          client: config.notifications.client,
          send: wakeSender(config.notifications),
        }
      : null)
  const devices = deps.devices ?? (database ? createPostgresDeviceStore(database, now) : new MemoryDeviceStore(now))
  const findable = deps.findable ?? createFindableStore(database, { inboxes, names, wallets }, now)
  const accounts = deps.accounts ?? createAccountStore(database, { devices, findable, inboxes, names, wallets }, now)
  const reports = deps.reports ?? createReportStore(database, { inboxes, names }, now)
  const feedback = deps.feedback ?? createFeedbackStore(database, now)
  const probeMarks = deps.probeMarks ?? (database ? createPostgresProbeMarks(database, now) : new MemoryProbeMarks(now))
  const probeIds = probeMarkIds(config.auth.challengeSecret, VERSION)
  /** The last run of the watcher on this instance (the full health report shows it). */
  let lastProbe: ProbeResult | null = null
  const probeStoreAlerts: ProbeStoreAlerts = { lastAt: null }
  const probeStatus = new TtlCache<ProbeStatus>(1, now)
  // The operator panel exists only with a wallet that may open it (README «Operator panel»).
  const adminOn = config.admin.wallets.size > 0
  const operator = adminOn
    ? (deps.operator ?? createOperatorStore(database, { names, reservations, wallets, inboxes }))
    : null
  const traffic = new TrafficClient(config.admin.traffic, deps.fetchImpl, now, log)
  const inboxChecksMinute = new RateLimiter(INBOX_CHECKS_PER_MINUTE, 60_000, now)
  const inboxChecksDay = new RateLimiter(INBOX_CHECKS_PER_DAY, 86_400_000, now)
  const nameFindsMinute = new RateLimiter(NAME_FINDS_PER_MINUTE, 60_000, now)
  const mainnet = new SolanaReader(config.rpc.mainnet, deps.fetchImpl)
  const seekerFacts = new TtlCache<SeekerFacts>(5000, now)
  const nowSeconds = () => Math.floor(now() / 1000)

  /** Checks the challenge and the signature over `message(nonce)`; returns the device key and the challenge. */
  function signedKey(
    body: SignedBody,
    message: (nonce: string) => string,
  ): { publicKey: Buffer; hex: string; nonce: string } {
    const nonce = checkChallenge(body.nonce, config.auth.challengeSecret, now())
    const publicKey = parsePublicKey(body.publicKey)
    checkSignature(publicKey, message(nonce), body.signature)
    return { publicKey, hex: publicKey.toString('hex'), nonce }
  }

  /**
   * The account a device key acts for: the one step every route takes from a device key to its account
   * (src/devices.ts). A revoked key, the old key after the move to a recovery key and a device that left
   * get `401 device_revoked`. With `DEVICES=off` the key is the account, as before.
   */
  async function deviceAccount(publicKey: Buffer): Promise<string> {
    const subject = keySubject(publicKey)
    // Whatever DEVICES says: the switch closes the routes that change devices, and a key revoked while it
    // was on stays revoked (src/devices.ts).
    const found = await devices.accountOf(subject)
    if (found.status === 'revoked') {
      throw new HttpError(401, 'device_revoked', 'this device was signed out of its account; sign in again')
    }
    return found.account
  }

  /** Whether `subject` is still an account of its own: one with a recovery key, or a key no account lists. */
  async function isOwnAccount(subject: string): Promise<boolean> {
    if ((await devices.recoveryOf(subject)) !== null) return true
    const found = await devices.accountOf(subject)
    return found.status === 'active' && found.account === subject
  }

  /**
   * Spends a device challenge, so a signed request acts once. Every signed route spends its challenge
   * here but `POST /names/inbox`, which the app asks again with one challenge for up to 90 s: every
   * challenge is random, and every signed text names its purpose, so one list serves them all.
   */
  async function spendChallenge(nonce: string): Promise<void> {
    if (!(await inboxes.spendNonce(nonce, challengeExpiresAt(nonce)))) {
      throw new HttpError(409, 'nonce_used', 'this challenge was used already; ask for a new one')
    }
  }

  /** Answers only "is this the address @name bound?", never the address itself. */
  async function walletBound(handle: string, address: string): Promise<{ handle: string; bound: boolean }> {
    const subject = await names.ownerOf(handle)
    const binding = subject ? await wallets.get(subject) : null
    return { handle, bound: binding?.address === address }
  }

  /** The Seeker badge of @name and its primary .skr name, only while mainnet still agrees. */
  async function seekerOf(req: IncomingMessage, rawHandle: unknown): Promise<object> {
    const handle = parseHandle(rawHandle)
    const subject = await names.ownerOf(handle)
    const binding = subject ? await wallets.get(subject) : null
    // Shown only after the person's own tap.
    if (!subject || !binding?.sgtMint) return { handle, seeker: false, skr: null }
    const mint = binding.sgtMint
    const key = `${binding.address}|${mint}`
    if (seekerFacts.peek(key) === undefined) takeSolana(req)
    const facts = await seekerFacts.get(key, SEEKER_FACTS_TTL_MS, async () => {
      const held = await holdsToken(mainnet, binding.address, mint)
      return { holdsToken: held, skr: held ? await primarySkrName(mainnet, binding.address, nowSeconds()) : null }
    })
    if (!facts.value.holdsToken) {
      // The token left the wallet: the badge goes, and the mint is free for its new holder.
      await wallets.hideBadge(subject)
      return { handle, seeker: false, skr: null }
    }
    return { handle, seeker: true, skr: facts.value.skr, checkedAt: new Date(facts.storedAt).toISOString() }
  }

  /** A handle from a JSON body: lookups carry it there, out of the paths that hosting logs keep. */
  async function handleBody(req: IncomingMessage): Promise<Record<string, unknown>> {
    const body = await readJsonBody(req, 256)
    return body !== null && typeof body === 'object' ? (body as Record<string, unknown>) : {}
  }

  /** Counts an inbox check against the asking account; a minute refused does not count against the day. */
  function takeInboxCheck(subject: string): void {
    const minute = inboxChecksMinute.take(subject)
    if (minute && inboxChecksDay.take(subject)) return
    const waitMs = minute ? inboxChecksDay.resetInMs(subject) : inboxChecksMinute.resetInMs(subject)
    throw new HttpError(429, 'rate_limited', 'too many inbox checks from this account', {
      headers: { 'retry-after': String(Math.max(1, Math.ceil(waitMs / 1000))) },
    })
  }

  /** The client's keys in every per-address limit in memory: its network, and an IPv6 client's /48. */
  const networkOf = (req: IncomingMessage) => limitKeys(clientIp(req, config.trustProxy))

  /** Counts `count` Solana provider calls for the client's network: `429 rate_limited` past the shared limit. */
  function takeSolana(req: IncomingMessage, count = 1): void {
    const network = networkOf(req)
    if (!solanaLimiter.take(network, count)) {
      throw limited(solanaLimiter, network, 'too many Solana reads from this network')
    }
  }

  /** A `429` for `keys` from `limit`, with the seconds until their windows start over. */
  function limited(limit: RateLimiter, keys: readonly LimitKey[], message: string): HttpError {
    return new HttpError(429, 'rate_limited', message, {
      headers: { 'retry-after': String(Math.max(1, Math.ceil(limit.resetInMs(keys) / 1000))) },
    })
  }

  /** Counts `action` for the client's networks a UTC day in the registry: `429 rate_limited` past a limit. */
  function countNetwork(req: IncomingMessage, action: 'wallet_check' | 'report' | 'feedback', message: string) {
    const counters = networkCounters(config.auth.challengeSecret, action, clientIp(req, config.trustProxy), now())
    return admitCount(reservations, counters, now(), { code: 'rate_limited', message })
  }

  /** A search's place in the account's minute, in memory: `429 rate_limited` past NAME_FINDS_PER_MINUTE. */
  function takeNameFindMinute(subject: string): void {
    if (nameFindsMinute.take(subject)) return
    throw new HttpError(429, 'rate_limited', 'too many searches from this account', {
      headers: { 'retry-after': String(Math.max(1, Math.ceil(nameFindsMinute.resetInMs(subject) / 1000))) },
    })
  }

  /**
   * Counts a search a UTC day for the account and its networks in one step: all or none, so a network
   * past its limit never takes from the account's own. Past the account's: `429 rate_limited`; past a
   * network's: `429 network_limited`, which the app words differently (one address can be many people).
   */
  async function countNameFind(req: IncomingMessage, subject: string): Promise<void> {
    const at = now()
    const limits = config.names.find
    const accountLimit = accountFindLimit(limits, await findable.askerFacts(subject), at)
    const counters = nameFindCounters(
      config.auth.challengeSecret,
      subject,
      clientIp(req, config.trustProxy),
      at,
      limits,
      accountLimit,
    )
    const over = await reservations.admit(counters, dayOf(at))
    if (over === null) return
    const headers = { 'retry-after': String(secondsToMidnight(at)) }
    if (over === 0) throw new HttpError(429, 'rate_limited', 'too many searches from this account today', { headers })
    throw new HttpError(429, 'network_limited', 'too many searches from this network today', { headers })
  }

  /** The handle and every other field of a lookup ride in the body: a query sits in the hosting provider's log. */
  function noQuery(url: URL): void {
    if (url.search !== '') throw new HttpError(400, 'query_not_allowed', 'send the fields in the JSON body')
  }

  /**
   * Refuses a stock buy or sell from a place where stocks are not traded (src/geo.ts). Two ordinary
   * tokens pass. While the stock list cannot be read, an order from such a place waits for it.
   */
  function checkStockTrade(req: IncomingMessage, stock: StockMatch | null | 'unknown'): void {
    if (stock === null) return
    const where = stockTradingAt(placeOf(req, config.geo))
    if (where === 'allowed') return
    if (stock === 'unknown') {
      throw new HttpError(503, 'upstream_unavailable', 'the provider is unavailable; try again later')
    }
    throw stockTradingRefused(where)
  }

  /**
   * The watcher's read of swaps: one quote, and with the production key the stock list too, since without
   * it stock orders from listed or unknown places wait. In production, swaps switched off (no key) are a
   * failure and are told like one; in development they are simply not read.
   */
  function swapRead(): (() => Promise<void>) | null {
    if (dflow.mode === 'off') {
      if (!config.production) return null
      return async () => {
        throw new HttpError(503, 'not_configured', 'swaps are not configured')
      }
    }
    if (dflow.mode !== 'production') return () => dflow.probe()
    return async () => {
      const [quote, list] = await Promise.allSettled([dflow.probe(), dflow.probeStocks()])
      // A failed quote says more than a failed list: it is told first.
      if (quote.status === 'rejected') throw quote.reason
      if (list.status === 'rejected') throw list.reason
    }
  }

  /** One run of the watcher (src/probe.ts) over the providers this Edge has set up. */
  async function probe(): Promise<ProbeResult> {
    const result = await runProbe({
      reads: {
        rpc: async () => {
          const bytes = await rpc.forward('mainnet', { jsonrpc: '2.0', id: 1, method: 'getSlot' })
          const slot = (JSON.parse(bytes.toString('utf8')) as { result?: unknown } | null)?.result
          if (typeof slot !== 'number' || !Number.isSafeInteger(slot) || slot <= 0) {
            throw new HttpError(502, 'rpc_error', 'the RPC answered without a slot')
          }
        },
        market: () => market.probe(),
        swap: swapRead(),
      },
      marks: probeMarks,
      ids: probeIds,
      version: VERSION,
      now,
      send: feedbackReady(config.feedback) ? (text) => sendOperatorText(config.feedback, text, deps.fetchImpl) : null,
      log,
      storeAlerts: probeStoreAlerts,
    })
    lastProbe = result
    return result
  }

  const routes: Route[] = [
    {
      // Public: only that Edge is up and which version it runs (the app and the uptime check read
      // these two). The full report needs the scheduler's secret.
      method: 'GET',
      name: '/health',
      pattern: /^\/health$/,
      handler: async ({ req, res }) => {
        if (!bearerMatches(req, config.cron.secret)) return sendJson(res, 200, { status: 'ok', version: VERSION })
        sendJson(res, 200, {
          status: 'ok',
          version: VERSION,
          production: config.production,
          uptimeSeconds: Math.round((now() - startedAt) / 1000),
          marketData: {
            plan: config.coingecko.plan,
            cacheEntries: market.cache.size,
            cacheHits: market.cache.hits,
            staleServed: market.cache.staleServed,
            // The watcher's market checks: calls, and checks a person's recent good answer stood in for.
            probe: { calls: market.probeCalls, seen: market.probeSeen },
          },
          swap: {
            mode: dflow.mode,
            calls: dflow.calls,
            failures: dflow.failures,
            // Failed reads of the stock list (also in `failures`), and when the last good one came.
            stockList: {
              failures: dflow.stockList.failures,
              lastGoodAt:
                dflow.stockList.lastGoodAt === null ? null : new Date(dflow.stockList.lastGoodAt).toISOString(),
            },
          },
          rpc: rpc.report(),
          privateRings: { configured: spr.configured, calls: spr.calls, failures: spr.failures },
          messagingTokens: { kid: tokens.kid, devIssuance: config.xmtpTokens.devIssuance },
          names: {
            store: names.kind,
            // The .skr hold as this instance read it: `until: null` means it does not end.
            skrHold: {
              on: skrHoldOn(config.reservations.skrHoldUntil, now()),
              until:
                config.reservations.skrHoldUntil === null
                  ? null
                  : new Date(config.reservations.skrHoldUntil).toISOString(),
            },
          },
          // The reservation switch as this instance read it: checked right after a deploy.
          reservations: {
            switch: config.reservations.enabled ? 'on' : 'off',
            openWave: config.reservations.openWave,
            store: reservations.kind,
            // Whether the bot can send its one message, and whether the scheduler may call the sweep.
            telegram: telegramReady(config.telegram) ? 'ready' : 'not_ready',
            sweep: config.cron.secret ? 'scheduled' : 'not_scheduled',
          },
          wallets: { store: wallets.kind, mainnetCalls: mainnet.calls },
          inboxes: { store: inboxes.kind },
          reports: { store: reports.kind },
          // Whether in-app feedback reaches the operator's bot; never the token or the chat.
          feedback: {
            store: feedback.kind,
            telegram: feedbackReady(config.feedback)
              ? 'ready'
              : config.feedback.incomplete
                ? 'incomplete'
                : 'not_ready',
          },
          // Whether the operator panel's routes exist and can show traffic; never its wallets or token.
          admin: { on: adminOn, traffic: adminOn && traffic.configured },
          // The watcher: what the shared marks say, and the last run on this instance.
          watcher: await readProbeStatus(probeMarks, probeIds).then(
            (status) => ({
              marks: probeMarks.kind,
              ...status,
              lastRunHere: lastProbe && {
                checkedAt: lastProbe.checkedAt,
                checks: lastProbe.checks,
                alert: lastProbe.alert,
              },
            }),
            () => ({ marks: probeMarks.kind, status: 'unavailable' }),
          ),
          // How this instance reads where a request comes from, shown for the request that asks.
          geo: { header: config.geo.trustHeader ? 'trusted' : 'not_trusted', ...placeOf(req, config.geo) },
          // Whether the AI gateway has a provider key; never the key itself.
          ai: {
            configured: ai.configured,
            tier: 'frontier_cloud',
            model: config.ai.model,
            calls: ai.calls,
            shared: ai.shared,
            fallbacks: ai.fallbacks,
            callsLeftToday: ai.callsLeftToday,
          },
        })
      },
    },
    {
      // Public and coarse: whether the watcher last found every provider working, and when it ran. The
      // uptime check reads it; which provider fails, and why, is in the full report and the operator's chat.
      method: 'GET',
      name: '/health/upstream',
      pattern: /^\/health\/upstream$/,
      handler: async ({ res }) => {
        const answer = await probeStatus
          .get('status', 30_000, () => readProbeStatus(probeMarks, probeIds))
          .then(
            ({ value }) => ({ status: value.status, checkedAt: value.checkedAt }),
            () => ({ status: 'unknown' as const, checkedAt: null }),
          )
        sendJson(res, 200, answer)
      },
    },
    {
      // A token logo from a known image host, so the phone never calls that host itself. Outside /market, the
      // logos of a list count in the general limit, not in the market reads; most come from the CDN.
      method: 'GET',
      name: '/logo',
      pattern: /^\/logo$/,
      handler: async ({ res, url }) => {
        const source = logoSource(url.searchParams.get('u'))
        const logo = await fetchLogo(source, deps.fetchImpl)
        sendImage(res, logo.bytes, logo.type)
      },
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
      name: '/market/list',
      pattern: /^\/market\/list$/,
      handler: async ({ res, url }) => {
        const { section, sort, page } = parseListQuery(url.searchParams)
        sendJson(res, 200, await screen.list(section, sort, page))
      },
    },
    {
      method: 'GET',
      name: '/market/trending',
      pattern: /^\/market\/trending$/,
      handler: async ({ res }) => sendJson(res, 200, await screen.trending()),
    },
    {
      method: 'GET',
      name: '/market/search',
      pattern: /^\/market\/search$/,
      handler: async ({ res, url }) =>
        sendJson(res, 200, await screen.search(parseSearchQuery(url.searchParams.get('q')))),
    },
    {
      method: 'GET',
      name: '/market/coin/:id',
      pattern: /^\/market\/coin\/([^/]+)$/,
      handler: async ({ res, params }) => sendJson(res, 200, await screen.coin(parseCoinId(params[0]))),
    },
    {
      method: 'GET',
      name: '/market/coin/:id/chart',
      pattern: /^\/market\/coin\/([^/]+)\/chart$/,
      handler: async ({ res, params, url }) => {
        const id = parseCoinId(params[0])
        sendJson(res, 200, await screen.coinChart(id, parseCoinChartDays(url.searchParams.get('days'))))
      },
    },
    {
      method: 'GET',
      name: '/market/coin/:id/ohlc',
      pattern: /^\/market\/coin\/([^/]+)\/ohlc$/,
      handler: async ({ res, params, url }) => {
        const id = parseCoinId(params[0])
        sendJson(res, 200, await screen.coinOhlc(id, parseCoinOhlcDays(url.searchParams.get('days'))))
      },
    },
    {
      method: 'GET',
      name: '/market/token/solana/:address/chart',
      pattern: /^\/market\/token\/solana\/([^/]+)\/chart$/,
      handler: async ({ res, params, url }) => {
        const address = params[0] ?? ''
        if (!isSolanaAddress(address)) throw new HttpError(400, 'invalid_address', 'not a Solana address')
        sendJson(res, 200, await screen.tokenChart(address, parseTokenChartRange(url.searchParams.get('range'))))
      },
    },
    {
      method: 'GET',
      name: '/swap/equities',
      pattern: /^\/swap\/equities$/,
      handler: async ({ res }) => {
        const { list, asOf, cache, stale } = await dflow.equities()
        sendJson(res, 200, { data: list, asOf, cache, ...(stale ? { stale } : {}) })
      },
    },
    {
      // POST: the wallet address goes in the body, out of the hosting logs.
      method: 'POST',
      name: '/swap/order',
      pattern: /^\/swap\/order$/,
      handler: async ({ req, res }) => {
        const query = parseOrderRequest(await readJsonBody(req, 1024))
        const stock = await dflow.stockOf(query)
        // With a wallet the answer carries a transaction to sign: a buy or a sell. A price alone stays open.
        if (query.userPublicKey !== null) checkStockTrade(req, stock)
        sendJson(res, 200, await dflow.order(query, stock))
      },
    },
    {
      method: 'POST',
      name: '/swap/submit',
      pattern: /^\/swap\/submit$/,
      handler: async ({ req, res }) => {
        const body = (await readJsonBody(req, 8 * 1024)) as { transaction?: unknown }
        const transaction = parseSignedTransaction(body.transaction)
        // Only stock orders come here (the provider adds its market maker's signature): without it the
        // signed transaction cannot land, so a refusal here leaves nothing on its way.
        const where = stockTradingAt(placeOf(req, config.geo))
        if (where !== 'allowed') throw stockTradingRefused(where)
        const { signature } = await dflow.submit(transaction)
        // The outcome can be unknown: the transaction may still land until its blockhash expires.
        if (signature === null) return sendJson(res, 202, { signature: null, outcome: 'unknown' })
        sendJson(res, 200, { signature })
      },
    },
    {
      // POST: a transaction signature leads to the wallet, so it stays out of the hosting logs too.
      method: 'POST',
      name: '/swap/order-status',
      pattern: /^\/swap\/order-status$/,
      handler: async ({ req, res }) =>
        sendJson(res, 200, { data: await dflow.orderStatus(parseOrderStatusRequest(await readJsonBody(req, 512))) }),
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
      method: 'GET',
      name: '/market/token/solana/:address/pools',
      pattern: /^\/market\/token\/solana\/([^/]+)\/pools$/,
      handler: async ({ res, params }) => {
        const address = params[0] ?? ''
        if (!isSolanaAddress(address)) throw new HttpError(400, 'invalid_address', 'not a Solana address')
        sendJson(res, 200, await market.solanaTokenPools(address))
      },
    },
    {
      method: 'GET',
      name: '/market/token/solana/:address/holders',
      pattern: /^\/market\/token\/solana\/([^/]+)\/holders$/,
      handler: async ({ res, params }) => {
        const address = params[0] ?? ''
        if (!isSolanaAddress(address)) throw new HttpError(400, 'invalid_address', 'not a Solana address')
        sendJson(res, 200, await market.solanaTopHolders(address))
      },
    },
    {
      method: 'GET',
      name: '/market/token/solana/:address/holders-chart',
      pattern: /^\/market\/token\/solana\/([^/]+)\/holders-chart$/,
      handler: async ({ res, params, url }) => {
        const address = params[0] ?? ''
        if (!isSolanaAddress(address)) throw new HttpError(400, 'invalid_address', 'not a Solana address')
        const days = parseHoldersChartDays(url.searchParams.get('days'))
        if (!days) throw new HttpError(400, 'invalid_query', 'days must be 7, 30 or max')
        sendJson(res, 200, await market.solanaHoldersChart(address, days))
      },
    },
    {
      method: 'GET',
      name: '/market/pools/solana/multi',
      pattern: /^\/market\/pools\/solana\/multi$/,
      handler: async ({ res, url }) => {
        const addresses = parseSolanaAddresses(url.searchParams.get('addresses'), MAX_POOLS_PER_REQUEST)
        if (!addresses)
          throw new HttpError(400, 'invalid_query', `addresses: 1–${MAX_POOLS_PER_REQUEST} Solana addresses`)
        sendJson(res, 200, await market.solanaPools(addresses))
      },
    },
    {
      method: 'GET',
      name: '/market/pools/solana/:address/trades',
      pattern: /^\/market\/pools\/solana\/([^/]+)\/trades$/,
      handler: async ({ res, params, url }) => {
        const address = params[0] ?? ''
        if (!isSolanaAddress(address)) throw new HttpError(400, 'invalid_address', 'not a Solana address')
        const rawToken = url.searchParams.get('token')
        if (rawToken !== null && !isSolanaAddress(rawToken)) {
          throw new HttpError(400, 'invalid_query', 'token: a Solana mint address')
        }
        sendJson(res, 200, await market.solanaPoolTrades(address, rawToken ?? undefined))
      },
    },
    {
      method: 'POST',
      name: '/ai/explain',
      pattern: /^\/ai\/explain$/,
      handler: async ({ req, res }) => {
        // Its own limit per network on top of the general one: each miss may cost a model call.
        const network = networkOf(req)
        if (!aiLimiter.take(network)) throw limited(aiLimiter, network, 'too many explanations from this network')
        const request = parseExplainRequest(await readJsonBody(req, 4096))
        sendJson(res, 200, await ai.explain(request))
      },
    },
    {
      method: 'POST',
      name: '/rpc/:cluster',
      pattern: /^\/rpc\/([a-z]+)$/,
      handler: async ({ req, res, params }) => {
        const cluster = parseCluster(params[0])
        const body = await readJsonBodyExact(req)
        // A batch of N costs N: the read limit took one already, the rest is taken here, all or none.
        const count = requestCount(validateRpcBody(body, cluster))
        const network = networkOf(req)
        if (count > 1 && !readLimiter.take(network, count - 1)) throw limited(readLimiter, network, 'too many requests')
        // The items that go to the provider also count in the limit every Solana provider call shares,
        // on either network: not an answer from Edge's cache, not one joining a call on its way, not a
        // signed transaction. Bytes as the answers came: a u64 such as `rentEpoch` keeps its exact value.
        sendJsonBytes(res, 200, await rpc.forward(cluster, body, (reads) => takeSolana(req, reads)))
      },
    },
    {
      method: 'POST',
      name: '/spr/:cluster/rpc',
      pattern: /^\/spr\/([a-z]+)\/rpc$/,
      handler: async ({ req, res, params }) => {
        const cluster = parseSprCluster(params[0])
        // A batch of N costs N, as on /rpc: the read limit took one, the rest is taken once the
        // batch is checked, all or none, before anything goes out; its reads also count in the limit
        // every Solana provider call shares (Helius bills the private rings too).
        const network = networkOf(req)
        const answer = await spr.rpc(cluster, await readJsonBodyExact(req), (count, reads) => {
          if (count > 1 && !readLimiter.take(network, count - 1))
            throw limited(readLimiter, network, 'too many requests')
          if (reads > 0) takeSolana(req, reads)
        })
        sendJsonBytes(res, answer.status, answer.body)
      },
    },
    {
      method: 'POST',
      name: '/spr/:cluster/indexer/:method',
      pattern: /^\/spr\/([a-z]+)\/indexer\/([A-Za-z]{1,64})$/,
      handler: async ({ req, res, params }) => {
        const cluster = parseSprCluster(params[0])
        const body = await readJsonBodyExact(req)
        const answer = await spr.indexer(cluster, params[1] ?? '', body, () => takeSolana(req))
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
    // Lookups of another person carry the handle (and the address or inbox) in a JSON body: a path or
    // a query sits in the hosting provider's request log beside the caller's IP, and would show who
    // looks up whom. There is no path form of any of them.
    {
      // "Is this the wallet @name bound?", yes or no. An account asks with its device key over a fresh
      // challenge (SIGNED_MESSAGE.walletCheck); a check nobody signed is answered too while
      // NAME_WALLET_CHECK is `open`, for the apps that do not sign it yet. Either way it counts a UTC
      // day per network in the registry, so pairs cannot be tried at scale.
      method: 'POST',
      name: '/names/wallet',
      pattern: /^\/names\/wallet$/,
      handler: async ({ req, res }) => {
        const body = (await readJsonBody(req, 1024)) as (SignedBody & { handle?: unknown; address?: unknown }) | null
        const fields = body !== null && typeof body === 'object' ? body : {}
        const handle = parseHandle(fields.handle)
        const address = fields.address
        if (!isWalletAddress(address)) throw new HttpError(400, 'invalid_address', 'address: a Solana address')
        if (fields.publicKey !== undefined || fields.nonce !== undefined || fields.signature !== undefined) {
          const { publicKey, hex, nonce } = signedKey(fields, (challenge) =>
            SIGNED_MESSAGE.walletCheck(handle, address, challenge),
          )
          if (!config.auth.serviceKeys.has(hex) && (await names.nameOf(await deviceAccount(publicKey))) === null) {
            throw new HttpError(403, 'no_name', 'claim a @name first')
          }
          await spendChallenge(nonce)
        } else if (config.names.walletCheck === 'signed') {
          throw new HttpError(401, 'signature_required', 'sign the check with the device key over a fresh challenge')
        }
        await countNetwork(req, 'wallet_check', 'too many wallet checks from this network today')
        sendJson(res, 200, await walletBound(handle, address))
      },
    },
    {
      method: 'POST',
      name: '/names/seeker',
      pattern: /^\/names\/seeker$/,
      handler: async ({ req, res }) => sendJson(res, 200, await seekerOf(req, (await handleBody(req)).handle)),
    },
    {
      // Asked with the reader's own device key, and counted per account (INBOX_CHECKS_PER_*).
      method: 'POST',
      name: '/names/inbox',
      pattern: /^\/names\/inbox$/,
      handler: async ({ req, res }) => {
        const body = (await readJsonBody(req, 1024)) as SignedBody & { handle?: unknown; inboxId?: unknown }
        const handle = parseHandle(body?.handle)
        const inboxId = parseInboxId(body.inboxId)
        const { publicKey, hex } = signedKey(body, (nonce) => SIGNED_MESSAGE.inboxCheck(handle, inboxId, nonce))
        const subject = await deviceAccount(publicKey)
        takeInboxCheck(subject)
        if (!config.auth.serviceKeys.has(hex) && (await names.nameOf(subject)) === null) {
          throw new HttpError(403, 'no_name', 'claim a @name first')
        }
        // One answer for a name that does not exist and for another inbox: yes or no, nothing more.
        const owner = await names.ownerOf(handle)
        const binding = owner ? await inboxes.get(owner) : null
        sendJson(res, 200, { handle, bound: binding?.inboxId === inboxId })
      },
    },
    {
      // «Findable by handle»: the account's own switch, off until the person turns it on (README «Search
      // by @name»). Without `findable` the request only reads it. Every call is signed over a fresh
      // challenge it spends.
      method: 'POST',
      name: '/names/findable',
      pattern: /^\/names\/findable$/,
      handler: async ({ req, res, url }) => {
        noQuery(url)
        const fields = onlyFields(await readJsonBody(req, 512), ['findable', 'publicKey', 'nonce', 'signature'])
        const wanted = fields.findable
        if (wanted !== undefined && typeof wanted !== 'boolean') {
          throw new HttpError(400, 'bad_findable', 'findable: true, false, or left out to read it')
        }
        const state = wanted === undefined ? 'read' : wanted ? 'on' : 'off'
        const { publicKey, nonce } = signedKey(fields, (challenge) => SIGNED_MESSAGE.findable(state, challenge))
        await spendChallenge(nonce)
        const subject = await deviceAccount(publicKey)
        if ((await names.nameOf(subject)) === null) throw new HttpError(403, 'no_name', 'claim a @name first')
        sendJson(res, 200, {
          findable: wanted === undefined ? await findable.get(subject) : await findable.set(subject, wanted),
        })
      },
    },
    {
      // A search by exact @name: the inbox of a person who turned search on, or null for every other
      // case with the same status, headers and body. Only an account with a @name and a bound inbox may
      // search, and its searches are counted; whom it looked for is never written (README «Search by
      // @name»).
      method: 'POST',
      name: '/names/find',
      pattern: /^\/names\/find$/,
      handler: async ({ req, res, url }) => {
        noQuery(url)
        const fields = onlyFields(await readJsonBody(req, 512), ['handle', 'publicKey', 'nonce', 'signature'])
        const handle = parseHandle(fields.handle)
        const { publicKey, nonce } = signedKey(fields, (challenge) => SIGNED_MESSAGE.nameFind(handle, challenge))
        await spendChallenge(nonce)
        const subject = await deviceAccount(publicKey)
        // Service keys get no way around it: searching is for people.
        if ((await names.nameOf(subject)) === null) throw new HttpError(403, 'no_name', 'claim a @name first')
        // Without an inbox of its own the account could not write to whoever it finds.
        if ((await inboxes.get(subject)) === null) throw new HttpError(403, 'no_inbox', 'bind your inbox first')
        takeNameFindMinute(subject)
        await countNameFind(req, subject)
        sendJson(res, 200, { handle, inboxId: await findable.find(handle) })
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
        const subject = await deviceAccount(publicKey)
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
      // The device key and the messaging identity key sign one text naming the account's own @name, the
      // inbox and a fresh challenge. Edge links the name only to the inbox it derives itself from the
      // identity key's address, or, for an account with a recovery key that signs too, to the inbox Edge
      // knows as this account's (below); the challenge works once.
      method: 'POST',
      name: '/inbox/bind',
      pattern: /^\/inbox\/bind$/,
      handler: async ({ req, res }) => {
        const body = (await readJsonBody(req, 2048)) as SignedBody & {
          inboxId?: unknown
          identitySignature?: unknown
          recoveryKey?: unknown
          recoverySignature?: unknown
        }
        const nonce = checkChallenge(body.nonce, config.auth.challengeSecret, now())
        const publicKey = parsePublicKey(body.publicKey)
        const claimed = parseInboxId(body.inboxId)
        const subject = await deviceAccount(publicKey)
        // Only the account that holds a name binds it, and the text carries that name, as Edge reads it.
        const handle = await names.nameOf(subject)
        if (handle === null) throw new HttpError(403, 'no_name', 'claim a @name first')
        const text = SIGNED_MESSAGE.inboxBind(handle, claimed, nonce)
        checkSignature(publicKey, text, body.signature)
        const recovery = await devices.recoveryOf(subject)
        if (inboxIdOf(signerAddress(text, body.identitySignature)) !== claimed) {
          // The inbox's first identity is not the key that signed: an inbox of 1.1.1–1.2.0 moved to a recovery
          // key, or one whose recovery key was replaced. The account's recovery key, checked below, binds it only
          // where Edge knows it as this account's: the inbox a hold kept when the account was deleted, which the
          // return took back with the name (src/accounts.ts), or the one bound to the account already.
          const known =
            recovery !== null &&
            ((await devices.inboxMarkOf(subject)) === inboxMark(claimed) ||
              (await inboxes.get(subject))?.inboxId === claimed)
          if (!known) throw new HttpError(400, 'inbox_not_yours', "the identity signature is not by this inbox's key")
        }
        // Once an account has a recovery key, only that key binds its @name to an inbox, beside the device
        // key: a stolen unlocked device cannot move the name to an inbox of its own. DEVICES=off keeps this.
        if (recovery !== null) {
          const proof = recoveryProof(body, text)
          if (proof === null) {
            throw new HttpError(403, 'recovery_key_needed', 'this account binds its inbox with its recovery key')
          }
          if (proof !== recovery) {
            throw new HttpError(403, 'not_your_recovery_key', 'this is not the recovery key of this account')
          }
        }
        if (!(await inboxes.spendNonce(nonce, challengeExpiresAt(nonce)))) {
          throw new HttpError(409, 'nonce_used', 'this challenge was used already; ask for a new one')
        }
        // While a hold or another account keeps this inbox's mark, nobody else binds it (src/accounts.ts).
        const result = await accounts.bindInbox(subject, claimed)
        if (result.status === 'taken') throw new HttpError(409, 'inbox_taken', 'this inbox is bound to another @name')
        sendJson(res, 200, { handle, inboxId: result.binding.inboxId, boundAt: result.binding.boundAt })
      },
    },
    {
      method: 'POST',
      name: '/wallet/unbind',
      pattern: /^\/wallet\/unbind$/,
      handler: async ({ req, res }) => {
        const body = (await readJsonBody(req, 2048)) as SignedBody
        const { publicKey, nonce } = signedKey(body, SIGNED_MESSAGE.walletUnbind)
        await spendChallenge(nonce)
        sendJson(res, 200, { unbound: await wallets.unbind(await deviceAccount(publicKey)) })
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
        const { publicKey, nonce } = signedKey(body, (challenge) => SIGNED_MESSAGE.seekerBadge(show, challenge))
        // Counted before the challenge is spent: over the limit, it stays good for a later try.
        if (show) takeSolana(req)
        await spendChallenge(nonce)
        const subject = await deviceAccount(publicKey)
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
        // One Genesis Token shows a badge on one account only.
        if (!shown)
          throw new HttpError(409, 'token_in_use', 'this Genesis Token already shows a badge on another account')
        const skr = await primarySkrName(mainnet, binding.address, nowSeconds())
        sendJson(res, 200, { seeker: true, skr, checkedAt: new Date(now()).toISOString() })
      },
    },
    ...registryRoutes({
      config,
      now,
      names,
      reservations,
      wallets,
      mainnet,
      clientIp: (req) => clientIp(req, config.trustProxy),
      log,
      signedKey,
      spendChallenge,
      deviceAccount,
      isOwnAccount,
      takeSolana,
    }),
    ...(config.devices.enabled
      ? deviceRoutes({ accounts, devices, names, inboxes, signedKey, spendChallenge, deviceAccount })
      : []),
    ...(wakes && config.devices.enabled
      ? notificationRoutes({
          ...wakes,
          now,
          names,
          signedKey,
          spendChallenge,
          deviceAccount,
        })
      : []),
    ...telegramRoutes({ config, reservations, log }),
    {
      // The person deletes their own account from the app: the device key signs a text with the @name the person typed
      // to confirm. The name is held
      // (src/accounts.ts), the inbox and wallet bindings go. Asked again after a lost answer, it finds
      // nothing left and answers the same.
      method: 'POST',
      name: '/account/delete',
      pattern: /^\/account\/delete$/,
      handler: async ({ req, res }) => {
        const body = (await readJsonBody(req, 1024)) as SignedBody & { handle?: unknown }
        const handle = parseHandle(body?.handle)
        const { publicKey, nonce } = signedKey(body, (challenge) => SIGNED_MESSAGE.accountDelete(handle, challenge))
        const subject = await deviceAccount(publicKey)
        const own = await names.nameOf(subject)
        if (own !== null && own !== handle) throw new HttpError(409, 'not_your_name', 'this key holds another @name')
        await spendChallenge(nonce)
        // Only the name the person signed goes, even if the key's name changed since the check above.
        if (own !== null) await accounts.delete(subject, handle)
        sendJson(res, 200, { deleted: true })
      },
    },
    {
      // A report the person built on their own phone from the messages they marked (src/reports.ts). The
      // device key signs the digest of the report text, so the text Edge stores is the one they saw.
      method: 'POST',
      name: '/reports',
      pattern: /^\/reports$/,
      handler: async ({ req, res }) => {
        // The report travels as a JSON string inside the body: escaping at most doubles it.
        const body = (await readJsonBody(req, 2 * REPORT_MAX_BYTES + 1024)) as SignedBody & { report?: unknown }
        const text = typeof body?.report === 'string' ? body.report : ''
        const report = parseReport(text, now())
        const digest = createHash('sha256').update(text, 'utf8').digest('hex')
        const { publicKey, nonce } = signedKey(body, (challenge) =>
          SIGNED_MESSAGE.report(report.inboxId, digest, challenge),
        )
        const subject = await deviceAccount(publicKey)
        if ((await names.nameOf(subject)) === null) throw new HttpError(403, 'no_name', 'claim a @name first')
        if ((await inboxes.get(subject))?.inboxId === report.inboxId) {
          throw new HttpError(400, 'own_inbox', 'a report names another person')
        }
        await spendChallenge(nonce)
        // New accounts do not lift the limit: a network counts its reports a day too (README «Limits»).
        const count = await countNetwork(req, 'report', 'too many reports from this network today')
        // The limits of each account live with the reports (src/reports.ts): every instance counts the same.
        const added = await reports.add(subject, report).catch(async (error: unknown) => {
          await giveBack(reservations, count, log)
          throw error
        })
        if (added.status === 'stored') return sendJson(res, 201, { received: true })
        await giveBack(reservations, count, log)
        const headers = { 'retry-after': String(Math.max(1, Math.ceil(added.retryAfterMs / 1000))) }
        if (added.status === 'repeat') {
          throw new HttpError(409, 'already_reported', 'this account reported this inbox in the last 24 hours', {
            headers,
          })
        }
        if (added.status === 'limited') {
          throw new HttpError(429, 'rate_limited', 'too many reports from this account today', { headers })
        }
        throw new HttpError(503, 'reports_busy', 'too many reports today; try again later', { headers })
      },
    },
    {
      // In-app feedback (src/feedback.ts): the text, the screenshots and the four facts
      // the person saw on their phone. The device key signs the digest of the feedback text, so what goes
      // to the operator is what they saw; the @name goes only when they ticked it, read here from the key.
      // Edge counts it and forwards it to the operator's bot, and keeps none of it.
      method: 'POST',
      name: '/feedback',
      pattern: /^\/feedback$/,
      handler: async ({ req, res }) => {
        if (!feedbackReady(config.feedback)) {
          throw new HttpError(503, 'feedback_off', 'feedback is not set up on this server')
        }
        // The feedback travels as a JSON string inside the body: base64 needs no escaping, the text little.
        const body = (await readJsonBody(req, FEEDBACK_MAX_BYTES + 32 * 1024)) as SignedBody & { feedback?: unknown }
        const text = typeof body?.feedback === 'string' ? body.feedback : ''
        const digest = createHash('sha256').update(text, 'utf8').digest('hex')
        const { publicKey, nonce } = signedKey(body, (challenge) => SIGNED_MESSAGE.feedback(digest, challenge))
        const subject = await deviceAccount(publicKey)
        const handle = await names.nameOf(subject)
        if (handle === null) throw new HttpError(403, 'no_name', 'claim a @name first')
        // The screenshots are decoded and checked only for an account's own signed feedback.
        const said = parseFeedback(text)
        await spendChallenge(nonce)
        // New accounts do not lift the limit: a network counts its feedback a day too (README «Limits»).
        const count = await countNetwork(req, 'feedback', 'too much feedback from this network today')
        const counter = feedbackCounter(config.auth.challengeSecret, subject)
        const bytes = Buffer.byteLength(text, 'utf8')
        const taken = await feedback.take(counter, bytes).catch(async (error: unknown) => {
          await giveBack(reservations, count, log)
          throw error
        })
        if (taken.status !== 'taken') {
          await giveBack(reservations, count, log)
          const headers = { 'retry-after': String(Math.max(1, Math.ceil(taken.retryAfterMs / 1000))) }
          if (taken.status === 'limited') {
            throw new HttpError(429, 'rate_limited', 'too much feedback from this account today', { headers })
          }
          throw new HttpError(503, 'feedback_busy', 'too much feedback today; try again tomorrow', { headers })
        }
        const delivery = await forwardFeedback(config.feedback, said, said.reply ? handle : null, deps.fetchImpl)
        log(`feedback ${delivery} images=${said.images.length}`)
        if (delivery === 'not_sent') {
          // It is surely not in the operator's chat: the person may send it again, and it counts once.
          await feedback.giveBack(counter, bytes, taken.day).catch(() => log('feedback give_back failed'))
          await giveBack(reservations, count, log)
          throw new HttpError(503, 'feedback_unavailable', 'the feedback could not be delivered; try again later', {
            headers: { 'retry-after': '60' },
          })
        }
        sendJson(res, 201, { received: true })
      },
    },
    ...(operator ? operatorRoutes({ config, now, wallets, operator, traffic, reports }) : []),
    {
      method: 'GET',
      name: '/cron/sweep',
      pattern: /^\/cron\/sweep$/,
      handler: async ({ req, res }) => {
        if (!bearerMatches(req, config.cron.secret)) throw new HttpError(401, 'unauthorized', 'unauthorized')
        const result = await sweep()
        // A part that failed makes the run a failure for the scheduler; the other parts did their work.
        if (result.failed) {
          throw new HttpError(500, 'sweep_failed', `the sweep failed in: ${result.failed.join(', ')}`, {
            details: { ...result },
          })
        }
        sendJson(res, 200, result)
      },
    },
    {
      method: 'GET',
      name: '/cron/probe',
      pattern: /^\/cron\/probe$/,
      handler: async ({ req, res }) => {
        if (!bearerMatches(req, config.cron.secret)) throw new HttpError(401, 'unauthorized', 'unauthorized')
        // The run worked whatever the providers said: their state is in the answer. Without its marks
        // it cannot tell a change from a repeat, so the scheduler sees the run fail.
        const result = await probe()
        sendJson(res, result.state === 'unavailable' ? 503 : 200, result)
      },
    },
    {
      method: 'POST',
      name: '/auth/messaging-token',
      pattern: /^\/auth\/messaging-token$/,
      handler: async ({ req, res }) => {
        const body = (await readJsonBody(req, 2048)) as SignedBody
        const { publicKey, hex, nonce } = signedKey(body, SIGNED_MESSAGE.messagingToken)
        const subject = await deviceAccount(publicKey)
        // Messaging is for accounts: a device key with a @name, or one of our own services.
        if (!config.auth.serviceKeys.has(hex) && (await names.nameOf(subject)) === null) {
          throw new HttpError(403, 'no_name', 'claim a @name first')
        }
        await spendChallenge(nonce)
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

  // Reservation routes exist only while reservations are on; deleting, Telegram off and the sweep always.
  const liveRoutes = routes.filter(
    (route) => config.reservations.enabled || !RESERVATION_ROUTE.test(route.name) || ALWAYS_ROUTE.test(route.name),
  )

  /**
   * The reports, the feedback counters and the name holds whose time is over; then lapses, wave times and the one Telegram message.
   * Four parts, each on its own: one that throws leaves the others
   * to run, and is named in `failed` (a part that failed counts nothing). Reports go first, so that
   * their keeping period never waits on the rest. On Vercel from the scheduler, locally from main.ts.
   */
  async function sweep(): Promise<
    SweepReport & {
      reports: { removed: number }
      feedback: { removed: number }
      holds: { ended: number }
      offers?: { removed: number }
      failed?: SweepPart[]
    }
  > {
    const failed: SweepPart[] = []
    async function part<T>(name: SweepPart, run: () => Promise<T>, none: T): Promise<T> {
      try {
        return await run()
      } catch (error) {
        failed.push(name)
        log(`sweep ${name} failed ${error instanceof Error ? error.name : 'unknown'}`)
        return none
      }
    }
    const removed = await part('reports', () => reports.sweep(now() - REPORT_KEEP_MS), 0)
    // A day's feedback counters go once the next day is over.
    const counters = await part('feedback', () => feedback.sweep(dayOf(now() - 86_400_000)), 0)
    const ended = await part('holds', () => accounts.endHolds(), 0)
    const report = await part('reservations', () => runSweep({ config, reservations, now, log }), NOTHING_SWEPT)
    // Offers for a device by QR live two minutes (src/devices.ts).
    if (wakes) await part('notifications', () => wakes.store.sweep(), 0)
    const offers = config.devices.enabled ? await part('offers', () => devices.sweepOffers(), 0) : null
    log(`sweep reports=${removed} feedback=${counters} holds=${ended}${offers === null ? '' : ` offers=${offers}`}`)
    return {
      ...report,
      feedback: { removed: counters },
      holds: { ended },
      ...(offers === null ? {} : { offers: { removed: offers } }),
      reports: { removed },
      ...(failed.length > 0 ? { failed } : {}),
    }
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const started = now()
    let routeName = 'unmatched'
    let status = 500
    try {
      // The site calls Edge from a browser; the app sends no origin. Errors carry the header too, so
      // the site can read their codes.
      const origin = req.headers.origin
      const allowedOrigin = typeof origin === 'string' && config.cors.origins.has(origin) ? origin : null
      res.setHeader('vary', 'origin')
      if (allowedOrigin) {
        res.setHeader('access-control-allow-origin', allowedOrigin)
        res.setHeader('access-control-expose-headers', 'retry-after')
      }
      // Inside the `try`: a path no URL parser can read (such as `//`) is a bad request, never a crash.
      let parsed: URL | null = null
      try {
        parsed = new URL(req.url ?? '/', 'http://edge.local')
      } catch {
        // Answered below, after the per-address limit.
      }
      const path = parsed?.pathname ?? ''
      // Counted per network: an IPv4 address, an IPv6 /64 and its /48, one shared bucket for an
      // unreadable address. Signing in and the account (SIGN_IN_PATHS), and the app's reads
      // (READ_ROUTE), count in limits of their own; everything else in the general one.
      const network = networkOf(req)
      const secretRoute = SECRET_ROUTE.test(path) && liveRoutes.some((route) => route.pattern.test(path))
      const bucket = SIGN_IN_PATHS.has(path) ? signInLimiter : READ_ROUTE.test(path) ? readLimiter : limiter
      if (!secretRoute && !bucket.take(network)) throw limited(bucket, network, 'too many requests')
      if (parsed === null) throw new HttpError(400, 'invalid_path', 'the request path cannot be read')
      const url = parsed
      const pathRoutes = liveRoutes.filter((route) => route.pattern.test(path))
      if (pathRoutes.length === 0) throw new HttpError(404, 'not_found', 'no such route')
      if (req.method === 'OPTIONS') {
        routeName = pathRoutes[0]?.name ?? 'unmatched'
        if (!allowedOrigin) throw new HttpError(403, 'origin_not_allowed', 'this origin may not call Edge')
        res.writeHead(204, {
          'access-control-allow-methods': [...new Set(pathRoutes.map((candidate) => candidate.method))].join(', '),
          'access-control-allow-headers': 'content-type',
          'access-control-max-age': '600',
          'cache-control': 'no-store',
        })
        res.end()
        status = 204
        return
      }
      const route = pathRoutes.find((candidate) => candidate.method === req.method)
      if (!route) throw new HttpError(405, 'method_not_allowed', 'method not allowed')
      routeName = route.name
      const cdn = route.method === 'GET' ? CDN_CACHE[route.name] : undefined
      if (cdn) allowSharedCache(res, cdnCacheControl(cdn))
      const params = (route.pattern.exec(url.pathname) ?? []).slice(1)
      await route.handler({ req, res, url, params })
      status = res.statusCode
    } catch (error) {
      const httpError = error instanceof HttpError ? error : new HttpError(500, 'internal_error', 'internal error')
      status = httpError.status
      if (!res.headersSent) {
        sendJson(
          res,
          status,
          { error: httpError.code, message: httpError.message, ...httpError.details },
          httpError.headers,
        )
      }
      if (!(error instanceof HttpError))
        log(`error route=${routeName} ${error instanceof Error ? error.name : 'unknown'}`)
    } finally {
      log(`${req.method} ${routeName} ${status} ${now() - started}ms`)
    }
  }

  return {
    handle,
    /** The names of the routes this Edge answers (tests check that every limit names real routes). */
    routeNames: liveRoutes.map((route) => route.name),
    /** The routes this Edge answers (a test checks that every one takes a device key to its account first). */
    routes: liveRoutes as readonly Route[],
    sweep,
    probe,
    tokens,
    market,
    rpc,
    spr,
    names,
    reservations,
    dflow,
    inboxes,
    operator,
    accounts,
    reports,
    feedback,
  }
}

/** Reservations share the registry: in Postgres the same database, in memory the same name store. */
function createReservationStore(database: Database | undefined, names: NameStore, now: () => number): ReservationStore {
  if (database && names.kind === 'postgres') return createPostgresReservationStore(database, now)
  if (names instanceof MemoryNameStore) return new MemoryReservationStore(names, now)
  throw new Error('reservations need the registry they share names with')
}
