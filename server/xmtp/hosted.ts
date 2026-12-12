// Mia's settings when she runs hosted (deploy/mia.fly.toml, deploy/mia.Dockerfile). Locally a missing
// key is made and saved in .local/, and a missing URL means a local server. Hosted, either would be
// wrong in a way nobody sees at once: a new wallet nobody holds the key of after a restart, a new
// database key over the old encrypted database, a request book left inside the image instead of on
// the volume. So hosted, every setting below must be there and readable, or she does not start.
// A problem names the variable, never its value.

import { createPrivateKey, createPublicKey, type KeyObject } from 'node:crypto'

import { base58 } from './pay-request.ts'

type Env = Readonly<Record<string, string | undefined>>

/**
 * Hosted: Fly.io names the app of every machine in FLY_APP_NAME, and her image sets
 * NODE_ENV=production. Neither is set by `npm run mia` on a developer's machine.
 */
export function isHosted(env: Env): boolean {
  return Boolean(env.FLY_APP_NAME) || env.NODE_ENV === 'production'
}

/** An Ed25519 private key from `read`, or null when it is not one. */
function ed25519(read: () => KeyObject): KeyObject | null {
  try {
    const key = read()
    return key.type === 'private' && key.asymmetricKeyType === 'ed25519' ? key : null
  } catch {
    return null
  }
}

/** Her Solana address for an Ed25519 key: the last 32 bytes of its public key. */
function addressOf(key: KeyObject): string {
  const spki = createPublicKey(key).export({ format: 'der', type: 'spki' })
  return base58(new Uint8Array(spki.subarray(spki.length - 32)))
}

/**
 * What stops a hosted start, one line per setting; empty when all is in order. Each line names the
 * variable and what is wrong with it, never the value.
 */
export function hostedSettingsProblems(env: Env): string[] {
  const problems: string[] = []
  /**
   * The value without the white space around it, or null after noting that it is missing. A stray
   * line ending left by the tool that set the value must not stop a start that works today.
   */
  const present = (name: string): string | null => {
    const value = env[name]?.trim()
    if (value === undefined || value === '') {
      problems.push(`${name} is missing`)
      return null
    }
    return value
  }

  const identity = present('MIA_IDENTITY_KEY')
  if (identity !== null && !/^(0x)?[0-9a-fA-F]{64}$/.test(identity)) {
    problems.push('MIA_IDENTITY_KEY is not a 32-byte hex key')
  }
  const database = present('MIA_DATABASE_KEY')
  if (database !== null && !/^[0-9a-fA-F]{64}$/.test(database)) {
    problems.push('MIA_DATABASE_KEY is not a 32-byte hex key')
  }

  const pkcs8 = present('MIA_WALLET_PKCS8')
  const wallet =
    pkcs8 === null
      ? null
      : /^(?:[0-9a-fA-F]{2})+$/.test(pkcs8)
        ? ed25519(() => createPrivateKey({ format: 'der', key: Buffer.from(pkcs8, 'hex'), type: 'pkcs8' }))
        : null
  if (pkcs8 !== null && !wallet) problems.push('MIA_WALLET_PKCS8 is not a hex PKCS#8 Ed25519 key')
  const address = present('MIA_WALLET_ADDRESS')
  if (address !== null && wallet && addressOf(wallet) !== address) {
    problems.push('MIA_WALLET_ADDRESS is not the address of MIA_WALLET_PKCS8')
  }

  const edgeKey = present('MIA_EDGE_KEY')
  if (edgeKey !== null && !ed25519(() => createPrivateKey(edgeKey.replace(/\\n/g, '\n')))) {
    problems.push('MIA_EDGE_KEY is not a PEM Ed25519 private key')
  }

  for (const name of ['EDGE_URL', 'XMTP_BACKEND_URL']) {
    const value = present(name)
    if (value === null) continue
    let protocol = ''
    try {
      protocol = new URL(value).protocol
    } catch {
      // Not a URL at all: said below.
    }
    if (protocol !== 'https:') problems.push(`${name} is not an https URL`)
  }

  const dataDir = present('MIA_DATA_DIR')
  if (dataDir !== null && !dataDir.startsWith('/')) problems.push('MIA_DATA_DIR is not an absolute path')

  const port = present('MIA_HEALTH_PORT')
  if (port !== null && !(/^\d{1,5}$/.test(port) && Number(port) >= 1 && Number(port) <= 65_535)) {
    problems.push('MIA_HEALTH_PORT is not a port number')
  }
  return problems
}
