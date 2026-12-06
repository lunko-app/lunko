// Edge configuration comes only from the environment. Secrets (provider keys, keyed RPC
// URLs, the token signing key) are read here and never logged or returned by any route.

import { randomBytes } from 'node:crypto'

export interface EdgeConfig {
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
  auth: {
    /** HMAC key for sign-in challenges. Random per process when absent (development). */
    challengeSecret: Buffer
    /** Device keys of our own services (Mia), allowed messaging tokens without a @name. */
    serviceKeys: ReadonlySet<string>
  }
  names: {
    /** Postgres URL of the @name registry. Absent: names live in memory (development). */
    databaseUrl: string | undefined
  }
  wallet: {
    /** Wallet sign-in (SIWS): the app's identity URI and its host, the same values the app sends (A-06). */
    signIn: { domain: string; uri: string }
  }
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

function readPort(value: string | undefined): number {
  const port = Number.parseInt(value ?? '8787', 10)
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be 1–65535')
  return port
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
  if (production && !databaseUrl) {
    throw new Error('NAMES_DATABASE_URL is required in production: names must outlive an instance')
  }
  return {
    host: env.HOST?.trim() || '127.0.0.1',
    port: readPort(env.PORT),
    production,
    coingecko: { apiKey, plan: readPlan(env.COINGECKO_PLAN?.trim(), apiKey) },
    rpc: {
      devnet: env.RPC_DEVNET_URL?.trim() || 'https://api.devnet.solana.com',
      mainnet: env.RPC_MAINNET_URL?.trim() || 'https://api.mainnet-beta.solana.com',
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
      ttlSeconds: Number.parseInt(env.XMTP_JWT_TTL_SECONDS ?? '600', 10),
      privateKeyPem: env.EDGE_JWT_PRIVATE_KEY?.replace(/\\n/g, '\n') || undefined,
    },
    rateLimitPerMinute: Number.parseInt(env.RATE_LIMIT_PER_MINUTE ?? '120', 10),
    trustProxy: env.TRUST_PROXY === '1' || env.VERCEL === '1',
    auth: {
      challengeSecret: readChallengeSecret(env.AUTH_CHALLENGE_SECRET, production),
      serviceKeys: readServiceKeys(env.SERVICE_KEYS),
    },
    names: { databaseUrl },
    wallet: { signIn: readSignInSite(env.WALLET_SIGN_IN_URI) },
  }
}
