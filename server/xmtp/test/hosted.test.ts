// Mia's hosted settings (hosted.ts): hosted, a missing or unreadable setting stops her start with a
// line that names the variable and never its value; locally nothing is checked, as before.

import assert from 'node:assert/strict'
import { generateKeyPairSync, randomBytes } from 'node:crypto'
import { describe, it } from 'node:test'

import { hostedSettingsProblems, isHosted } from '../hosted.ts'
import { base58 } from '../pay-request.ts'

/** Throwaway keys in the shapes mia.ts writes them, made fresh for each run. */
function goodEnv(): Record<string, string> {
  const wallet = generateKeyPairSync('ed25519')
  const spki = wallet.publicKey.export({ format: 'der', type: 'spki' })
  const edge = generateKeyPairSync('ed25519')
  return {
    EDGE_URL: 'https://edge.example.test',
    MIA_DATA_DIR: '/data',
    MIA_DATABASE_KEY: randomBytes(32).toString('hex'),
    // As Fly keeps a multi-line secret pasted on one line: the line breaks written as \n.
    MIA_EDGE_KEY: String(edge.privateKey.export({ format: 'pem', type: 'pkcs8' })).replace(/\n/g, '\\n'),
    MIA_HEALTH_PORT: '8080',
    MIA_IDENTITY_KEY: `0x${randomBytes(32).toString('hex')}`,
    MIA_WALLET_ADDRESS: base58(new Uint8Array(spki.subarray(spki.length - 32))),
    MIA_WALLET_PKCS8: wallet.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('hex'),
    XMTP_BACKEND_URL: 'https://messaging.example.test',
  }
}

describe('hosted or local', () => {
  it('is hosted on Fly.io or in her production image, and local otherwise', () => {
    assert.equal(isHosted({ FLY_APP_NAME: 'mia' }), true)
    assert.equal(isHosted({ NODE_ENV: 'production' }), true)
    assert.equal(isHosted({}), false)
    assert.equal(isHosted({ NODE_ENV: 'development', FLY_APP_NAME: '' }), false)
  })
})

describe("Mia's hosted settings", () => {
  it('accept a complete set, with the identity key with or without 0x and the edge key with real line breaks', () => {
    const env = goodEnv()
    assert.deepEqual(hostedSettingsProblems(env), [])
    assert.deepEqual(hostedSettingsProblems({ ...env, MIA_IDENTITY_KEY: env.MIA_IDENTITY_KEY!.slice(2) }), [])
    assert.deepEqual(hostedSettingsProblems({ ...env, MIA_EDGE_KEY: env.MIA_EDGE_KEY!.replace(/\\n/g, '\n') }), [])
  })

  it('name every missing setting, an empty one included', () => {
    assert.deepEqual(hostedSettingsProblems({}), [
      'MIA_IDENTITY_KEY is missing',
      'MIA_DATABASE_KEY is missing',
      'MIA_WALLET_PKCS8 is missing',
      'MIA_WALLET_ADDRESS is missing',
      'MIA_EDGE_KEY is missing',
      'EDGE_URL is missing',
      'XMTP_BACKEND_URL is missing',
      'MIA_DATA_DIR is missing',
      'MIA_HEALTH_PORT is missing',
    ])
    assert.deepEqual(hostedSettingsProblems({ ...goodEnv(), MIA_DATABASE_KEY: '  ' }), ['MIA_DATABASE_KEY is missing'])
  })

  it('name a malformed setting', () => {
    const env = goodEnv()
    const other = goodEnv()
    const rsa = generateKeyPairSync('rsa', { modulusLength: 1024 })
    const cases: [Record<string, string>, string][] = [
      [{ MIA_IDENTITY_KEY: 'abcd' }, 'MIA_IDENTITY_KEY is not a 32-byte hex key'],
      [{ MIA_IDENTITY_KEY: `0x${'g'.repeat(64)}` }, 'MIA_IDENTITY_KEY is not a 32-byte hex key'],
      [{ MIA_DATABASE_KEY: env.MIA_DATABASE_KEY!.slice(1) }, 'MIA_DATABASE_KEY is not a 32-byte hex key'],
      [{ MIA_DATABASE_KEY: `0x${env.MIA_DATABASE_KEY}` }, 'MIA_DATABASE_KEY is not a 32-byte hex key'],
      [{ MIA_WALLET_PKCS8: 'not hex' }, 'MIA_WALLET_PKCS8 is not a hex PKCS#8 Ed25519 key'],
      [{ MIA_WALLET_PKCS8: env.MIA_WALLET_PKCS8!.slice(0, 40) }, 'MIA_WALLET_PKCS8 is not a hex PKCS#8 Ed25519 key'],
      [
        { MIA_WALLET_PKCS8: rsa.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('hex') },
        'MIA_WALLET_PKCS8 is not a hex PKCS#8 Ed25519 key',
      ],
      [{ MIA_WALLET_ADDRESS: other.MIA_WALLET_ADDRESS! }, 'MIA_WALLET_ADDRESS is not the address of MIA_WALLET_PKCS8'],
      [{ MIA_EDGE_KEY: 'BEGIN PRIVATE KEY' }, 'MIA_EDGE_KEY is not a PEM Ed25519 private key'],
      [
        { MIA_EDGE_KEY: String(rsa.privateKey.export({ format: 'pem', type: 'pkcs8' })) },
        'MIA_EDGE_KEY is not a PEM Ed25519 private key',
      ],
      [{ EDGE_URL: 'http://edge.example.test' }, 'EDGE_URL is not an https URL'],
      [{ XMTP_BACKEND_URL: 'messaging.example.test' }, 'XMTP_BACKEND_URL is not an https URL'],
      [{ MIA_DATA_DIR: 'data' }, 'MIA_DATA_DIR is not an absolute path'],
      [{ MIA_HEALTH_PORT: '0' }, 'MIA_HEALTH_PORT is not a port number'],
      [{ MIA_HEALTH_PORT: '80a' }, 'MIA_HEALTH_PORT is not a port number'],
      [{ MIA_HEALTH_PORT: '70000' }, 'MIA_HEALTH_PORT is not a port number'],
    ]
    for (const [change, problem] of cases) {
      assert.deepEqual(hostedSettingsProblems({ ...env, ...change }), [problem], problem)
    }
  })

  it('never put a value in a line', () => {
    const env = goodEnv()
    const broken = {
      ...env,
      EDGE_URL: 'ftp://user:pass@edge.example.test',
      MIA_DATABASE_KEY: `${env.MIA_DATABASE_KEY}ff`,
      MIA_EDGE_KEY: env.MIA_EDGE_KEY!.slice(0, 60),
      MIA_IDENTITY_KEY: `${env.MIA_IDENTITY_KEY}00`,
      MIA_WALLET_ADDRESS: goodEnv().MIA_WALLET_ADDRESS!,
      MIA_WALLET_PKCS8: `${env.MIA_WALLET_PKCS8}0`,
    }
    const lines = hostedSettingsProblems(broken)
    assert.equal(lines.length, 5)
    for (const line of lines) {
      for (const value of Object.values(broken)) {
        if (value.length >= 8) assert.ok(!line.includes(value.slice(0, 8)), line)
      }
      assert.ok(!line.includes('pass'), line)
    }
  })
})
