// Short-lived tokens for the self-hosted messaging server. The messaging server checks
// them with our public key; it never sees the private key.
//
// Production issuance must follow a device-key signature; that flow is not built yet,
// so tokens are issued only by the development route, which refuses to run in
// production (see config.ts).

import { createPrivateKey, createPublicKey, generateKeyPairSync, type KeyObject } from 'node:crypto'
import { exportJWK, SignJWT, type JWK } from 'jose'

import type { EdgeConfig } from './config.ts'

/** The scope the messaging server requires on every token (its `required_scopes`). */
export const MESSAGING_SCOPE = 'xmtp:access'

export interface TokenIssuer {
  kid: string
  publicKeyPem: string
  jwks(): Promise<{ keys: JWK[] }>
  issue(subject: string): Promise<{ token: string; expiresAt: string }>
}

export function createTokenIssuer(config: EdgeConfig['xmtpTokens'], now: () => number = Date.now): TokenIssuer {
  let privateKey: KeyObject
  if (config.privateKeyPem) {
    privateKey = createPrivateKey(config.privateKeyPem)
  } else {
    privateKey = generateKeyPairSync('ed25519').privateKey
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('EDGE_JWT_PRIVATE_KEY must be an Ed25519 key')
  }
  const publicKey = createPublicKey(privateKey)
  const publicKeyPem = publicKey.export({ format: 'pem', type: 'spki' }).toString()
  const kid = `edge-${Buffer.from(publicKey.export({ format: 'der', type: 'spki' }))
    .subarray(-8)
    .toString('hex')}`

  return {
    kid,
    publicKeyPem,
    async jwks() {
      const jwk = await exportJWK(publicKey)
      return { keys: [{ ...jwk, alg: 'EdDSA', kid, use: 'sig' }] }
    },
    async issue(subject: string) {
      const issuedAt = Math.floor(now() / 1000)
      const expiresAt = issuedAt + config.ttlSeconds
      const token = await new SignJWT({ scope: MESSAGING_SCOPE })
        .setProtectedHeader({ alg: 'EdDSA', kid, typ: 'JWT' })
        .setIssuer(config.issuer)
        .setAudience(config.audience)
        .setSubject(subject)
        .setIssuedAt(issuedAt)
        .setExpirationTime(expiresAt)
        .sign(privateKey)
      return { token, expiresAt: new Date(expiresAt * 1000).toISOString() }
    },
  }
}
