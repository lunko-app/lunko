// Writes the local configuration of the messaging server into .local/, which is never
// committed:
//   backend.toml  server configuration; it trusts only the development token key
//   postgres.env  database credentials for the db service
//   backend.env   database URL for the backend service
//   edge.env      development token key, the dev token route and service keys for Lunko Edge
//
// Running it again keeps the existing secrets, because the database volume was created
// with them; backend.toml is always rewritten from the key.
//
// The key id, issuer, audience and scope come from Lunko Edge's own code, so the server
// checks exactly what Edge issues. Install server/edge first (npm ci).

import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

import { loadConfig } from '../edge/src/config.ts'
import { createTokenIssuer, MESSAGING_SCOPE } from '../edge/src/xmtp-tokens.ts'

/** Never change it once clients have connected: every client database is bound to it. */
const IDENTIFIER = 'app.lunko.xmtp.local'

const localDir = join(import.meta.dirname, '.local')
mkdirSync(localDir, { recursive: true })

function readEnvFile(path: string): Record<string, string | undefined> {
  return existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {}
}

function writeLocal(name: string, lines: string[]) {
  writeFileSync(join(localDir, name), `${lines.join('\n')}\n`, { mode: 0o600 })
}

// Lunko Edge: the development signing key and the dev token route.
const previousEdge = readEnvFile(join(localDir, 'edge.env'))
const privateKeyPem =
  previousEdge.EDGE_JWT_PRIVATE_KEY ||
  generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }).toString()
// Service keys: kept across runs, plus Mia's sign-in key when mia-edge-key.pem exists, so that
// she signs in locally the same way as hosted (without it she uses the dev token route).
const serviceKeys = new Set(
  (previousEdge.SERVICE_KEYS ?? '')
    .split(',')
    .map((key) => key.trim())
    .filter(Boolean),
)
const miaKeyFile = join(localDir, 'mia-edge-key.pem')
if (existsSync(miaKeyFile)) {
  const miaPublicKey = createPublicKey(createPrivateKey(readFileSync(miaKeyFile, 'utf8')))
  serviceKeys.add(miaPublicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('hex'))
}
writeLocal('edge.env', [
  '# Development token key for Lunko Edge, written by server/xmtp/setup.ts. Never commit it.',
  `EDGE_JWT_PRIVATE_KEY="${privateKeyPem.trim().replaceAll('\n', '\\n')}\\n"`,
  'XMTP_DEV_TOKENS=1',
  ...(serviceKeys.size > 0 ? [`SERVICE_KEYS=${[...serviceKeys].join(',')}`] : []),
])

// Database credentials, kept across runs.
const password = readEnvFile(join(localDir, 'postgres.env')).POSTGRES_PASSWORD || randomBytes(24).toString('base64url')
writeLocal('postgres.env', ['POSTGRES_USER=xmtp', `POSTGRES_PASSWORD=${password}`, 'POSTGRES_DB=xmtp'])
// The database is reachable only on the compose network, so the connection is plain. The hosted
// one (deploy/db.fly.toml) is likewise reachable only on Fly's private WireGuard network; a
// database on any other network needs sslmode=verify-full instead.
writeLocal('backend.env', [`XMTP_DATABASE_URL=postgres://xmtp:${password}@db:5432/xmtp?sslmode=disable`])

// Edge reads server/edge/.env first and .local/edge.env over it (npm run dev:messaging),
// so the issuer and audience are resolved the same way here.
const edge = loadConfig({
  ...readEnvFile(join(import.meta.dirname, '..', 'edge', '.env')),
  EDGE_JWT_PRIVATE_KEY: privateKeyPem,
  XMTP_DEV_TOKENS: '1',
}).xmtpTokens
const { kid, publicKeyPem } = createTokenIssuer(edge)

writeLocal('backend.toml', [
  '# Local messaging server, written by setup.ts. Never commit it.',
  '',
  '[server]',
  `identifier = "${IDENTIFIER}"`,
  '',
  '[database]',
  'url = "env:XMTP_DATABASE_URL"',
  '',
  '[telemetry]',
  '# Prometheus stays inside the compose network: compose.yaml does not publish it.',
  'metrics_listen = "0.0.0.0:9464"',
  '',
  '# Only tokens that Lunko Edge signs with the key below, for this audience and issuer,',
  '# carrying the messaging scope. Health and the published configuration stay open.',
  '[auth]',
  'enabled = true',
  `audiences = ["${edge.audience}"]`,
  `issuers = ["${edge.issuer}"]`,
  `required_scopes = ["${MESSAGING_SCOPE}"]`,
  '',
  '[[auth.keys]]',
  `kid = "${kid}"`,
  'alg = "EdDSA"',
  `public_key = """\n${publicKeyPem.trim()}\n"""`,
  '',
  '# The end-to-end tests open dozens of inboxes a minute from one address. Local stack only.',
  '[rate_limits]',
  'enabled = false',
])

console.log(`Wrote ${localDir}`)
console.log(`  server identifier ${IDENTIFIER} · token key ${kid} · issuer ${edge.issuer} · audience ${edge.audience}`)
console.log('Next: docker compose up -d --wait (here), then npm run dev:messaging in server/edge.')
