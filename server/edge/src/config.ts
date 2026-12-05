// Edge configuration comes only from the environment. Secrets (provider keys, keyed RPC
// URLs, the token signing key) are read here and never logged or returned by any route.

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
}

function readPlan(value: string | undefined, apiKey: string | undefined): EdgeConfig['coingecko']['plan'] {
  if (value === 'pro' || value === 'demo' || value === 'public') return value
  return apiKey ? 'pro' : 'public'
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
  return {
    host: env.HOST?.trim() || '127.0.0.1',
    port: readPort(env.PORT),
    production,
    coingecko: { apiKey, plan: readPlan(env.COINGECKO_PLAN?.trim(), apiKey) },
    rpc: {
      devnet: env.RPC_DEVNET_URL?.trim() || 'https://api.devnet.solana.com',
      mainnet: env.RPC_MAINNET_URL?.trim() || 'https://api.mainnet-beta.solana.com',
    },
    xmtpTokens: {
      devIssuance,
      issuer: env.XMTP_JWT_ISSUER?.trim() || 'lunko-edge',
      audience: env.XMTP_JWT_AUDIENCE?.trim() || 'xmtp',
      ttlSeconds: Number.parseInt(env.XMTP_JWT_TTL_SECONDS ?? '600', 10),
      privateKeyPem: env.EDGE_JWT_PRIVATE_KEY?.replace(/\\n/g, '\n') || undefined,
    },
    rateLimitPerMinute: Number.parseInt(env.RATE_LIMIT_PER_MINUTE ?? '120', 10),
  }
}
