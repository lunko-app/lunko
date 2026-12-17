import { wakeConfig } from './notification-provider.ts'
// Edge configuration comes only from the environment. Secrets (provider keys, keyed RPC
// URLs, the token signing key) are read here and never logged or returned by any route.

import { randomBytes, X509Certificate } from 'node:crypto'

import { readAiModel, type AiConfig } from './ai.ts'
import type { FeedbackConfig } from './feedback.ts'
import { hostOf } from './postgres.ts'
import { isWalletAddress } from './solana-identity.ts'

/** How many searches by exact @name a UTC day: per account by its tier, and per client network. */
export interface NameFindLimits {
  /** An account with its @name for more than a day and no Seeker badge shown. */
  perDay: number
  /** An account whose @name is younger than a day. */
  newPerDay: number
  /** An account that shows the Seeker badge, whatever its age. */
  seekerPerDay: number
  /** Every account together, from one address (IPv4, IPv6 /64) and from its wider networks. */
  network: { address: number; wide: number }
}

export interface EdgeConfig {
  notifications?: import('./notification-provider.ts').WakeConfig | null
  host: string
  port: number
  production: boolean
  coingecko: {
    apiKey: string | undefined
    /** `pro` uses pro-api.coingecko.com with a paid key, `demo` the demo key, `public` no key. */
    plan: 'pro' | 'demo' | 'public'
  }
  rpc: {
    devnet: string
    mainnet: string
  }
  /** Private rings (a shielded pool) for practice money on devnet. */
  spr: {
    /** Provider key for the pool's RPC and indexer. Absent: the /spr routes answer 503. */
    heliusApiKey: string | undefined
    devnet: {
      rpcUrl: string
      /** Base of the indexer API; each method is posted to `<indexerUrl>/<method>`. */
      indexerUrl: string
    }
    provingKeys: {
      /** Public host of the pool's proving keys. */
      origin: string
      /** The pinned key set (`proving-keys/<set>/`); only its files are served. */
      set: string
    }
  }
  xmtpTokens: {
    /** Issue messaging tokens without a device signature. Local development only. */
    devIssuance: boolean
    issuer: string
    audience: string
    ttlSeconds: number
    /** PEM-encoded Ed25519 private key. Generated per process when absent (development). */
    privateKeyPem: string | undefined
  }
  rateLimitPerMinute: number
  /** Behind a hosting proxy (Vercel, Fly.io) the client address comes from its header. */
  trustProxy: boolean
  /** Where a request comes from (src/geo.ts). */
  geo: {
    /** On Vercel its network sets the client's country and region in request headers; elsewhere a client could. */
    trustHeader: boolean
    /** Off Vercel and outside production, the country every request is taken to come from; null: unknown. */
    devCountry: string | null
  }
  auth: {
    /** HMAC key for sign-in challenges. Random per process when absent (development). */
    challengeSecret: Buffer
    /** Device keys of our own services (Mia), allowed messaging tokens without a @name. */
    serviceKeys: ReadonlySet<string>
  }
  names: {
    /** Postgres URL of the @name registry. Absent: names live in memory (development). */
    databaseUrl: string | undefined
    /**
     * The CA certificate (PEM) the registry's server certificate must chain to, with its host name
     * checked. Absent: the connection is encrypted but the certificate is not checked (README «Database»).
     */
    databaseCa: string | undefined
    /** New @names a UTC day from one network before the work grows or a claim is refused (README «Names»). */
    claimsPerDay: number
    /** `optional`: a claim's proof of work is checked when it comes; `required`: a claim without one is refused. */
    pow: 'optional' | 'required'
    /** `open`: `POST /names/wallet` also answers a check nobody signed; `signed`: only an account's own. */
    walletCheck: 'open' | 'signed'
    /** Searches by exact @name a UTC day (README «Search by @name»). */
    find: NameFindLimits
  }
  wallet: {
    /** Wallet sign-in (SIWS): the app's identity URI and its host, the same values the app sends. */
    signIn: { domain: string; uri: string }
  }
  /** Swap and tokenized stocks. */
  dflow: {
    apiKey: string | undefined
    /** `production` with a key; `developer`: the provider's keyless test endpoints, outside production only; `off`. */
    mode: 'production' | 'developer' | 'off'
  }
  /** Browser origins allowed to call Edge (the site); the app sends no origin. */
  cors: { origins: ReadonlySet<string> }
  /** WebAuthn for the Name Key: relying party and the origins whose answers are accepted. */
  passkey: { rpId: string; origins: string[] }
  devices: {
    /**
     * Whether the routes that change devices and the recovery key exist (src/devices.ts):
     * `/account/recovery`, `/account/restore` and `/devices/*`; off, they answer 404 and the offer sweep
     * rests. Off unless `DEVICES=on`: it needs sql/pending/2026-12-16-devices.sql applied first. Turning it
     * off again forgets nothing: every route keeps turning a device key into its account through
     * `edge.devices` while the table is there, so a revoked key stays revoked.
     */
    enabled: boolean
  }
  reservations: {
    /**
     * Whether the reservation routes (`/reservations/*`, `/seeker/*`, `/cards/*`, `/telegram/*`,
     * `/cron/*`) exist at all; off, they answer 404. Off unless `RESERVATIONS=on`, whatever NODE_ENV says; `/names` answers either way.
     */
    enabled: boolean
    /**
     * The highest open wave (0 = none): moving a reservation to the app needs its wave open. None
     * unless `OPEN_WAVE` says so, whatever NODE_ENV says.
     */
    openWave: number
    /** When the hold of names equal to a `.skr` ends (ms since epoch); null while it holds. */
    skrHoldUntil: number | null
    /**
     * Reservations a UTC day from one network, each counted on its own. Only one home is refused: an
     * IPv6 /64 past `address` (`429 limit_reached`). An IPv4 address may stand for a whole mobile
     * carrier or relay, so past `address` it pays more work, and it is refused only past `v4Cap`. An
     * IPv4 /24, an IPv6 /56 and an IPv6 /48 are never refused: past their number the work doubles,
     * and doubles again every as many more, up to ×16.
     */
    limits: { address: number; v4Cap: number; v4Net24: number; v6Net56: number; v6Net48: number }
    /**
     * Proof-of-work difficulty: PBKDF2 iterations per attempt and the largest counter to find. There
     * is no daily ceiling: once `rampFrom` reservations of the day are in, every further `rampStep`
     * doubles the counter (up to ×16), so a flood slows itself down and nobody is refused for it.
     */
    pow: { cost: number; counterMax: number; rampFrom: number; rampStep: number }
  }
  /** The bot that sends the one message about a wave (README "Telegram"). Without a token it is off. */
  telegram: TelegramConfig
  /** The operator's feedback bot (README "Feedback"): in-app feedback goes there. Without both it is off. */
  feedback: FeedbackConfig
  /** The shared secret the scheduler sends to `/cron/sweep`; without it the route does not exist. */
  cron: { secret: string | null }
  /** The operator panel (README «Operator panel»): read-only figures for the wallets listed here. */
  admin: {
    /** Wallets that may sign in. Empty: every `/admin/*` path answers 404, as if it did not exist. */
    wallets: ReadonlySet<string>
    /** Read access to the site's Web Analytics for `/admin/traffic`; null answers 503 there. */
    traffic: AnalyticsAccess | null
  }
  /** The AI gateway (`POST /ai/explain`): public market signals only; falls back to templates without a key. */
  ai: AiConfig
}

/** The hosting provider's Web Analytics of the site: the token is a secret and never leaves Edge. */
export interface AnalyticsAccess {
  token: string
  projectId: string
  teamId: string
}

export interface TelegramConfig {
  /** The bot token from BotFather; null keeps the bot off and `/telegram/link` answers 503. */
  token: string | null
  /** The secret Telegram sends with every webhook call (`X-Telegram-Bot-Api-Secret-Token`). */
  webhookSecret: string | null
  /** The bot's username, for the start link. */
  username: string
  /** The Bot API origin; a loopback http address only for tests. */
  apiBase: string
}

export const DEFAULT_CORS_ORIGINS = [
  'https://lunko.app',
  'http://127.0.0.1:4180',
  'http://127.0.0.1:4181',
  'http://127.0.0.1:5180',
  'http://localhost:4180',
  'http://localhost:4181',
  'http://localhost:5180',
] as const

/** A browser origin on this machine: allowed by default only outside production. */
function isLocalOrigin(origin: string): boolean {
  const host = new URL(origin).hostname
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]'
}

/** The default origins: in production only the site itself, never a local address. */
export function defaultCorsOrigins(production: boolean): string[] {
  return DEFAULT_CORS_ORIGINS.filter((origin) => !production || !isLocalOrigin(origin))
}

function readChallengeSecret(value: string | undefined, production: boolean): Buffer {
  const secret = value?.trim()
  if (!secret) {
    if (production) throw new Error('AUTH_CHALLENGE_SECRET is required in production')
    return randomBytes(32)
  }
  const bytes = Buffer.from(secret, 'base64url')
  if (bytes.length < 32) throw new Error('AUTH_CHALLENGE_SECRET must be at least 32 bytes, base64url')
  return bytes
}

function readServiceKeys(value: string | undefined): ReadonlySet<string> {
  const keys = (value ?? '')
    .split(',')
    .map((key) => key.trim().toLowerCase())
    .filter(Boolean)
  for (const key of keys) {
    if (!/^[0-9a-f]{64}$/.test(key)) throw new Error('SERVICE_KEYS: Ed25519 public keys, 64 hex characters each')
  }
  return new Set(keys)
}

function readPlan(value: string | undefined, apiKey: string | undefined): EdgeConfig['coingecko']['plan'] {
  if (value === 'pro' || value === 'demo' || value === 'public') return value
  return apiKey ? 'pro' : 'public'
}

function readUpstream(name: string, value: string | undefined, fallback: string): string {
  const raw = value?.trim() || fallback
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error(`${name} must be a URL`)
  }
  const loopback = url.hostname === '127.0.0.1' || url.hostname === 'localhost'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error(`${name} must use https`)
  }
  return raw
}

/** The app's identity URI: an https origin, the same one the wallet shows during authorization. */
function readSignInSite(value: string | undefined): EdgeConfig['wallet']['signIn'] {
  const raw = value?.trim() || 'https://lunko.app'
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error('WALLET_SIGN_IN_URI must be a URL')
  }
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('WALLET_SIGN_IN_URI must be an https origin, e.g. https://lunko.app')
  }
  return { domain: url.host, uri: url.origin }
}

function readKeySet(value: string | undefined): string {
  const set = value?.trim() || '78751f5d1c591777'
  if (!/^[0-9a-f]{16}$/.test(set)) throw new Error('SPR_PROVING_KEY_SET must be 16 lowercase hex digits')
  return set
}

/** A whole-number setting: digits only (no sign, exponent or hex), within its range; empty takes the default. */
/** A secret is never echoed in an error: only its name and the form it must have. */
function readSecret(name: string, value: string | undefined, pattern: RegExp, form: string): string | null {
  const raw = value?.trim() || ''
  if (!raw) return null
  if (!pattern.test(raw)) throw new Error(`${name} must be ${form}`)
  return raw
}

function readTelegram(env: NodeJS.ProcessEnv): TelegramConfig {
  const token = readSecret(
    'TELEGRAM_BOT_TOKEN',
    env.TELEGRAM_BOT_TOKEN,
    /^\d{5,16}:[A-Za-z0-9_-]{30,64}$/,
    'the token BotFather gave',
  )
  const webhookSecret = readSecret(
    'TELEGRAM_WEBHOOK_SECRET',
    env.TELEGRAM_WEBHOOK_SECRET,
    /^[A-Za-z0-9_-]{32,256}$/,
    '32–256 characters of A–Z, a–z, 0–9, _ and -',
  )
  // Fail closed: a bot without the webhook secret would take updates from anyone; the pair is always
  // set together, so a secret alone is a mistake too.
  if (token && !webhookSecret) throw new Error('TELEGRAM_WEBHOOK_SECRET is required with TELEGRAM_BOT_TOKEN')
  if (webhookSecret && !token) throw new Error('TELEGRAM_BOT_TOKEN is required with TELEGRAM_WEBHOOK_SECRET')
  const username = env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, '') || 'LunkoApp_bot'
  if (!/^[A-Za-z][A-Za-z0-9_]{3,30}bot$/i.test(username)) {
    throw new Error('TELEGRAM_BOT_USERNAME must be a bot username, such as LunkoApp_bot')
  }
  return {
    token,
    webhookSecret,
    username,
    apiBase: readUpstream('TELEGRAM_API_URL', env.TELEGRAM_API_URL, 'https://api.telegram.org').replace(/\/+$/, ''),
  }
}

/**
 * The operator's feedback bot: its token and the operator's chat with it. Unlike the reservation bot, one without the
 * other does not stop Edge: feedback stays off and `/health` says the setup is incomplete, so a deploy
 * between setting the two leaves every other route working.
 */
/**
 * The operator's feedback bot and the operator's chat with it. The bot is a bot of its own when
 * TELEGRAM_FEEDBACK_BOT_TOKEN is set, or else the name bot of TELEGRAM_BOT_TOKEN: either way the
 * messages go only to the chat of TELEGRAM_FEEDBACK_CHAT_ID, so feedback is on once that chat is set.
 */
function readFeedback(env: NodeJS.ProcessEnv, nameBotToken: string | null): FeedbackConfig {
  const ownToken = readSecret(
    'TELEGRAM_FEEDBACK_BOT_TOKEN',
    env.TELEGRAM_FEEDBACK_BOT_TOKEN,
    /^\d{5,16}:[A-Za-z0-9_-]{30,64}$/,
    'the token BotFather gave',
  )
  const token = ownToken ?? nameBotToken
  const chatId = readSecret(
    'TELEGRAM_FEEDBACK_CHAT_ID',
    env.TELEGRAM_FEEDBACK_CHAT_ID,
    /^-?[1-9][0-9]{0,19}$/,
    'a chat id',
  )
  const both = token !== null && chatId !== null
  return {
    apiBase: readUpstream('TELEGRAM_API_URL', env.TELEGRAM_API_URL, 'https://api.telegram.org').replace(/\/+$/, ''),
    chatId: both ? chatId : null,
    // A bot of its own without the chat, or the chat without any bot. The name bot alone is not a half:
    // it has its own work, and feedback is simply off until the chat is set.
    incomplete: (ownToken !== null && chatId === null) || (chatId !== null && token === null),
    token: both ? token : null,
  }
}

/** The operator panel's wallets: base58 addresses of 32 bytes. An error names the variable, never a value. */
function readAdminWallets(value: string | undefined): ReadonlySet<string> {
  const wallets = (value ?? '')
    .split(',')
    .map((wallet) => wallet.trim())
    .filter(Boolean)
  for (const wallet of wallets) {
    if (!isWalletAddress(wallet)) throw new Error('ADMIN_WALLETS: Solana addresses (base58, 32 bytes), comma-separated')
  }
  return new Set(wallets)
}

/** All three or none: a token without its project, or the reverse, is a mistake that stops the start. */
function readAnalytics(env: NodeJS.ProcessEnv): AnalyticsAccess | null {
  const token = readSecret(
    'VERCEL_ANALYTICS_TOKEN',
    env.VERCEL_ANALYTICS_TOKEN,
    /^[A-Za-z0-9_.-]{16,512}$/,
    'a Vercel access token',
  )
  const projectId = readSecret(
    'VERCEL_ANALYTICS_PROJECT_ID',
    env.VERCEL_ANALYTICS_PROJECT_ID,
    /^prj_[A-Za-z0-9]{8,64}$/,
    'a project id such as prj_…',
  )
  const teamId = readSecret(
    'VERCEL_ANALYTICS_TEAM_ID',
    env.VERCEL_ANALYTICS_TEAM_ID,
    /^team_[A-Za-z0-9]{8,64}$/,
    'a team id such as team_…',
  )
  if (token && projectId && teamId) return { token, projectId, teamId }
  if (token || projectId || teamId) {
    throw new Error(
      'VERCEL_ANALYTICS_TOKEN, VERCEL_ANALYTICS_PROJECT_ID and VERCEL_ANALYTICS_TEAM_ID go together: all three or none',
    )
  }
  return null
}

function readInteger(name: string, value: string | undefined, fallback: number, min: number, max: number): number {
  const raw = value?.trim()
  if (!raw) return fallback
  const number = /^[0-9]{1,15}$/.test(raw) ? Number(raw) : Number.NaN
  if (!Number.isInteger(number) || number < min || number > max)
    throw new Error(`${name} must be an integer ${min}–${max}`)
  return number
}

function readOrigins(value: string | undefined, production: boolean): ReadonlySet<string> {
  const raw = value?.trim()
  const origins = raw
    ? raw
        .split(',')
        .map((origin) => origin.trim())
        .filter(Boolean)
    : defaultCorsOrigins(production)
  for (const origin of origins) {
    let url: URL
    try {
      url = new URL(origin)
    } catch {
      throw new Error('CORS_ORIGINS: comma-separated origins such as https://lunko.app')
    }
    if (url.origin !== origin) throw new Error('CORS_ORIGINS: origins only, no path or trailing slash')
  }
  return new Set(origins)
}

/** Origins whose WebAuthn answers Edge accepts: https sites, local http sites, the app's signing key. */
function readPasskeyOrigins(value: string | undefined): string[] {
  const origins = (value?.trim() || 'https://lunko.app')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean)
  for (const origin of origins) {
    const app = /^android:apk-key-hash:[A-Za-z0-9_-]{43}$/.test(origin)
    const site = /^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(origin) || /^http:\/\/localhost(:\d+)?$/.test(origin)
    if (!app && !site)
      throw new Error('PASSKEY_ORIGINS: https origins, http://localhost:<port> or android:apk-key-hash:<hash>')
  }
  return origins
}

function readRpId(value: string | undefined): string {
  const rpId = value?.trim() || 'lunko.app'
  // A relying party is a domain name: an IP address such as 127.0.0.1 is never one.
  if (!/^(localhost|[a-z0-9-]+(\.[a-z0-9-]+)+)$/.test(rpId) || /^[0-9.]+$/.test(rpId)) {
    throw new Error('PASSKEY_RP_ID must be a domain such as lunko.app (or localhost)')
  }
  return rpId
}

/** One of `choices`; unset means the first, anything else stops Edge at start. */
function readChoice<T extends string>(name: string, value: string | undefined, choices: readonly [T, ...T[]]): T {
  const raw = value?.trim()
  if (!raw) return choices[0]
  if ((choices as readonly string[]).includes(raw)) return raw as T
  throw new Error(`${name} must be ${choices.join(' or ')}`)
}

/** A CA certificate in PEM, its line breaks as they are or written as `\n`; never echoed in an error. */
function readCertificate(name: string, value: string | undefined): string | undefined {
  const pem = value?.replace(/\\n/g, '\n').trim()
  if (!pem) return undefined
  try {
    if (!new X509Certificate(pem).ca) throw new Error('not a CA')
  } catch {
    throw new Error(`${name} must be the CA certificate of the database, in PEM`)
  }
  return pem
}

/** `DEV_COUNTRY`: two capital letters, for local runs only; production refuses it at start. */
function readDevCountry(value: string | undefined, production: boolean): string | null {
  const raw = value?.trim()
  if (!raw) return null
  if (production) throw new Error('DEV_COUNTRY must not be set in production')
  if (!/^[A-Z]{2}$/.test(raw)) throw new Error('DEV_COUNTRY must be a two-letter country code, such as DE')
  return raw
}

/** `on` or `off`; unset means `fallback`, anything else stops Edge at start. */
function readSwitch(name: string, value: string | undefined, fallback: boolean): boolean {
  const raw = value?.trim()
  if (!raw) return fallback
  if (raw === 'on') return true
  if (raw === 'off') return false
  throw new Error(`${name} must be on or off`)
}

/** An ISO time with its zone, such as 2027-01-31T00:00:00Z or 2027-01-31T02:00+02:00. */
const ISO_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/

/**
 * A moment given as an ISO time with its zone; empty is null. Date.parse alone also reads "12" as
 * a year, 2027-02-30 as 2 March and 24:00 as the next day: such a value stops the start instead.
 */
function readTime(name: string, value: string | undefined): number | null {
  const raw = value?.trim()
  if (!raw) return null
  const fields = ISO_TIME.exec(raw)
    ?.slice(1, 7)
    .map((field) => Number(field ?? 0))
  if (fields) {
    const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] = fields
    const read = new Date(Date.UTC(year, month - 1, day, hour, minute, second))
    const time = Date.parse(raw)
    const same =
      read.getUTCFullYear() === year &&
      read.getUTCMonth() === month - 1 &&
      read.getUTCDate() === day &&
      read.getUTCHours() === hour &&
      read.getUTCMinutes() === minute &&
      read.getUTCSeconds() === second
    if (same && !Number.isNaN(time)) return time
  }
  throw new Error(`${name} must be an ISO time with its zone, such as 2027-01-31T00:00:00Z`)
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): EdgeConfig {
  const production = env.NODE_ENV === 'production'
  const apiKey = env.COINGECKO_API_KEY?.trim() || undefined
  const devIssuance = env.XMTP_DEV_TOKENS === '1'
  if (production && devIssuance) {
    throw new Error('XMTP_DEV_TOKENS must not be enabled in production')
  }
  if (production && !env.EDGE_JWT_PRIVATE_KEY) {
    throw new Error('EDGE_JWT_PRIVATE_KEY is required in production')
  }
  const databaseUrl = env.NAMES_DATABASE_URL?.trim() || undefined
  const databaseCa = readCertificate('NAMES_DATABASE_CA', env.NAMES_DATABASE_CA)
  if (databaseCa && databaseUrl && !hostOf(databaseUrl)) {
    // The certificate is checked against the one host of the URL (src/postgres.ts).
    throw new Error('NAMES_DATABASE_CA needs NAMES_DATABASE_URL to name one host')
  }
  const dflowKey = env.DFLOW_API_KEY?.trim() || undefined
  const telegram = readTelegram(env)
  if (production && !databaseUrl) {
    throw new Error('NAMES_DATABASE_URL is required in production: names must outlive an instance')
  }
  const mainnetUrl = env.RPC_MAINNET_URL?.trim() || undefined
  if (production && !mainnetUrl) {
    // The public endpoint is rate-limited: Seeker checks and the .skr hold would fail under load.
    throw new Error('RPC_MAINNET_URL is required in production: Seeker checks and the .skr hold read mainnet')
  }
  return {
    host: env.HOST?.trim() || '127.0.0.1',
    port: readInteger('PORT', env.PORT, 8787, 1, 65_535),
    production,
    coingecko: { apiKey, plan: readPlan(env.COINGECKO_PLAN?.trim(), apiKey) },
    rpc: {
      devnet: env.RPC_DEVNET_URL?.trim() || 'https://api.devnet.solana.com',
      mainnet: readUpstream('RPC_MAINNET_URL', mainnetUrl, 'https://api.mainnet-beta.solana.com'),
    },
    spr: {
      heliusApiKey: env.HELIUS_API_KEY?.trim() || undefined,
      devnet: {
        rpcUrl: readUpstream('SPR_DEVNET_RPC_URL', env.SPR_DEVNET_RPC_URL, 'https://beta-devnet.helius-rpc.com/'),
        indexerUrl: readUpstream(
          'SPR_DEVNET_INDEXER_URL',
          env.SPR_DEVNET_INDEXER_URL,
          'https://devnet.helius-rpc.com/v1/spr',
        ),
      },
      provingKeys: {
        origin: readUpstream(
          'SPR_PROVING_KEYS_ORIGIN',
          env.SPR_PROVING_KEYS_ORIGIN,
          'https://d3gbdb0egjwcw9.cloudfront.net',
        ).replace(/\/+$/, ''),
        set: readKeySet(env.SPR_PROVING_KEY_SET),
      },
    },
    xmtpTokens: {
      devIssuance,
      issuer: env.XMTP_JWT_ISSUER?.trim() || 'lunko-edge',
      audience: env.XMTP_JWT_AUDIENCE?.trim() || 'xmtp',
      ttlSeconds: readInteger('XMTP_JWT_TTL_SECONDS', env.XMTP_JWT_TTL_SECONDS, 600, 60, 86_400),
      privateKeyPem: env.EDGE_JWT_PRIVATE_KEY?.replace(/\\n/g, '\n') || undefined,
    },
    rateLimitPerMinute: readInteger('RATE_LIMIT_PER_MINUTE', env.RATE_LIMIT_PER_MINUTE, 120, 1, 1_000_000),
    trustProxy: env.TRUST_PROXY === '1' || env.VERCEL === '1',
    geo: { trustHeader: env.VERCEL === '1', devCountry: readDevCountry(env.DEV_COUNTRY, production) },
    auth: {
      challengeSecret: readChallengeSecret(env.AUTH_CHALLENGE_SECRET, production),
      serviceKeys: readServiceKeys(env.SERVICE_KEYS),
    },
    names: {
      databaseUrl,
      databaseCa,
      // 50 while no released app sends a proof of work (`GET /names/pow`); the app release that solves
      // it brings this back to 20.
      claimsPerDay: readInteger('NAME_CLAIMS_PER_DAY', env.NAME_CLAIMS_PER_DAY, 50, 1, 100_000),
      pow: readChoice('NAME_POW', env.NAME_POW, ['optional', 'required']),
      walletCheck: readChoice('NAME_WALLET_CHECK', env.NAME_WALLET_CHECK, ['open', 'signed']),
      find: {
        perDay: readInteger('NAME_FIND_PER_DAY', env.NAME_FIND_PER_DAY, 20, 1, 100_000),
        newPerDay: readInteger('NAME_FIND_NEW_PER_DAY', env.NAME_FIND_NEW_PER_DAY, 5, 1, 100_000),
        seekerPerDay: readInteger('NAME_FIND_SEEKER_PER_DAY', env.NAME_FIND_SEEKER_PER_DAY, 40, 1, 100_000),
        network: {
          address: readInteger('NAME_FIND_NETWORK_ADDRESS', env.NAME_FIND_NETWORK_ADDRESS, 200, 1, 1_000_000),
          wide: readInteger('NAME_FIND_NETWORK_WIDE', env.NAME_FIND_NETWORK_WIDE, 1000, 1, 1_000_000),
        },
      },
    },
    wallet: { signIn: readSignInSite(env.WALLET_SIGN_IN_URI) },
    dflow: {
      apiKey: dflowKey,
      mode: dflowKey ? 'production' : production ? 'off' : 'developer',
    },
    cors: { origins: readOrigins(env.CORS_ORIGINS, production) },
    passkey: { rpId: readRpId(env.PASSKEY_RP_ID), origins: readPasskeyOrigins(env.PASSKEY_ORIGINS) },
    notifications: wakeConfig(env),
    devices: { enabled: readSwitch('DEVICES', env.DEVICES, false) },
    reservations: {
      // Fail closed: a deploy that forgets these, or a host that leaves NODE_ENV unset, opens nothing.
      enabled: readSwitch('RESERVATIONS', env.RESERVATIONS, false),
      openWave: readInteger('OPEN_WAVE', env.OPEN_WAVE, 0, 0, 3),
      skrHoldUntil: readTime('SKR_HOLD_UNTIL', env.SKR_HOLD_UNTIL),
      limits: {
        address: readInteger('RESERVATION_LIMIT_PER_DAY', env.RESERVATION_LIMIT_PER_DAY, 20, 1, 100_000),
        v4Cap: readInteger('RESERVATION_CAP_PER_DAY_V4', env.RESERVATION_CAP_PER_DAY_V4, 300, 1, 1_000_000),
        v4Net24: readInteger('RESERVATION_RAMP_V4_24', env.RESERVATION_RAMP_V4_24, 100, 1, 1_000_000),
        v6Net56: readInteger('RESERVATION_RAMP_V6_56', env.RESERVATION_RAMP_V6_56, 40, 1, 1_000_000),
        v6Net48: readInteger('RESERVATION_RAMP_V6_48', env.RESERVATION_RAMP_V6_48, 200, 1, 1_000_000),
      },
      pow: {
        cost: readInteger('POW_COST', env.POW_COST, 5000, 100, 1_000_000),
        counterMax: readInteger('POW_COUNTER_MAX', env.POW_COUNTER_MAX, 600, 10, 1_000_000),
        rampFrom: readInteger('POW_RAMP_FROM', env.POW_RAMP_FROM, 5000, 1, 10_000_000),
        rampStep: readInteger('POW_RAMP_STEP', env.POW_RAMP_STEP, 5000, 1, 10_000_000),
      },
    },
    telegram,
    feedback: readFeedback(env, telegram.token),
    cron: {
      secret: readSecret('CRON_SECRET', env.CRON_SECRET, /^[!-~]{16,256}$/, '16–256 printable characters'),
    },
    admin: { wallets: readAdminWallets(env.ADMIN_WALLETS), traffic: readAnalytics(env) },
    ai: {
      apiKey: env.ANTHROPIC_API_KEY?.trim() || undefined,
      model: readAiModel(env.ANTHROPIC_MODEL),
      apiBase: readUpstream('ANTHROPIC_API_URL', env.ANTHROPIC_API_URL, 'https://api.anthropic.com').replace(
        /\/+$/,
        '',
      ),
      ratePerMinute: readInteger('AI_RATE_LIMIT_PER_MINUTE', env.AI_RATE_LIMIT_PER_MINUTE, 10, 1, 1_000_000),
      dailyCalls: readInteger('AI_DAILY_CALLS', env.AI_DAILY_CALLS, 2000, 0, 10_000_000),
    },
  }
}
