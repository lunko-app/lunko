// The TLS of the registry's connection: encrypted always, and with the database's CA certificate
// (`NAMES_DATABASE_CA`) checked against that CA and the host name too. The two certificates below were
// made for these tests; their keys were not kept.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { PeerCertificate } from 'node:tls'

import { loadConfig } from '../src/config.ts'
import { hostOf, tlsOf, type CheckedTls } from '../src/postgres.ts'

/** A CA (CN "Edge test database CA", CA:TRUE). */
const CA = [
  '-----BEGIN CERTIFICATE-----',
  'MIIBpzCCAU2gAwIBAgIULH5OJxSC0KnvZFLN0t93OQ1qLyMwCgYIKoZIzj0EAwIw',
  'IDEeMBwGA1UEAwwVRWRnZSB0ZXN0IGRhdGFiYXNlIENBMCAXDTI2MTIxMzAyMjgx',
  'M1oYDzIxMjYxMTE5MDIyODEzWjAgMR4wHAYDVQQDDBVFZGdlIHRlc3QgZGF0YWJh',
  'c2UgQ0EwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAAQ4CjH8igFAMsYBVQRiq0rT',
  'Jp2Q8yXte/ZxqRqiZJJJt2VWl0svVl2SNbeCV0XaW8l7oCs+BtNAd6XYaK99l8jE',
  'o2MwYTAdBgNVHQ4EFgQUEjDYVslVI6zazDeL4QJ3YNFIh9IwHwYDVR0jBBgwFoAU',
  'EjDYVslVI6zazDeL4QJ3YNFIh9IwDwYDVR0TAQH/BAUwAwEB/zAOBgNVHQ8BAf8E',
  'BAMCAQYwCgYIKoZIzj0EAwIDSAAwRQIhAKnFR9Ga/Uy/lBzmMSMQxig5sGSujddH',
  '02P2FuZrcVhqAiBBNM3CQs4ZtzsdhnyzXLEfyznCf6pFYt9ldA8H/fLh5g==',
  '-----END CERTIFICATE-----',
].join('\n')
/** A certificate it signed for `localhost` (CA:FALSE): not a CA. */
const LEAF = [
  '-----BEGIN CERTIFICATE-----',
  'MIIBfTCCASKgAwIBAgIUXvI8/M72cDU0MLGGQ23pX8fMwBEwCgYIKoZIzj0EAwIw',
  'FDESMBAGA1UEAwwJbG9jYWxob3N0MCAXDTI2MTIxMzAyMjgxNFoYDzIxMjYxMTE5',
  'MDIyODE0WjAUMRIwEAYDVQQDDAlsb2NhbGhvc3QwWTATBgcqhkjOPQIBBggqhkjO',
  'PQMBBwNCAAQKu23Me32YTVIzVRoH51txqkTr/tX2LBmaYGGH5IkR07v6Q5eBtw8a',
  'IiW0rLjyCW4bd8LHRGrLnC+o2q/M+GYUo1AwTjAdBgNVHQ4EFgQUnIYYGampriYg',
  'mo29ZqDBdLZDPCswHwYDVR0jBBgwFoAUnIYYGampriYgmo29ZqDBdLZDPCswDAYD',
  'VR0TAQH/BAIwADAKBggqhkjOPQQDAgNJADBGAiEAlt3vXhvRFx3c9+0BP1h/8gOx',
  'fYqqSddn2sRqVuJrZUgCIQC5jt7w2RD5Gkjw8U2BiBwFBxJErvy8tQOS+ZrrqIgF',
  'aw==',
  '-----END CERTIFICATE-----',
].join('\n')
/** What Node reads of a peer certificate to check its host. */
const peer = (subjectaltname: string) => ({ subject: { CN: 'database' }, subjectaltname }) as unknown as PeerCertificate

describe('Lunko Edge · the database connection', () => {
  it('is encrypted always, and checks the certificate and the host against the CA once one is given', () => {
    assert.equal(tlsOf(null, 'db.example.test'), 'require')
    const checked = tlsOf(CA, 'db.example.test') as CheckedTls
    assert.equal(checked.ca, CA)
    assert.equal(checked.rejectUnauthorized, true)
  })

  it('checks the certificate against the host of the URL, an IP address too, whatever name TLS was handed', () => {
    // postgres.js hands TLS no name for an IP address, and Node would check that certificate as `localhost`.
    const byAddress = tlsOf(CA, '127.0.0.1') as CheckedTls
    assert.ok(byAddress.checkServerIdentity('localhost', peer('DNS:localhost')) instanceof Error)
    assert.equal(byAddress.checkServerIdentity('localhost', peer('IP Address:127.0.0.1')), undefined)
    const byV6 = tlsOf(CA, '::1') as CheckedTls
    assert.equal(byV6.checkServerIdentity('localhost', peer('IP Address:0:0:0:0:0:0:0:1')), undefined)
    assert.ok(byV6.checkServerIdentity('localhost', peer('DNS:localhost')) instanceof Error)
    const byName = tlsOf(CA, 'db.example.test') as CheckedTls
    assert.equal(byName.checkServerIdentity('db.example.test', peer('DNS:db.example.test')), undefined)
    assert.ok(byName.checkServerIdentity('db.example.test', peer('DNS:other.example.test')) instanceof Error)
    // No host matches no certificate.
    assert.ok((tlsOf(CA, '') as CheckedTls).checkServerIdentity('localhost', peer('DNS:localhost')) instanceof Error)
  })

  it('reads the one host of a database URL, and stops at a CA with a URL of several hosts without showing it', () => {
    assert.equal(hostOf('postgres://lunko_edge@db.example.test:6543/postgres'), 'db.example.test')
    assert.equal(hostOf('postgres://lunko_edge@127.0.0.1:5432/lunko'), '127.0.0.1')
    assert.equal(hostOf('postgres://lunko_edge@[::1]:5432/lunko'), '::1')
    const several = 'postgres://lunko_edge@a.example.test:5432,b.example.test:5432/lunko'
    assert.equal(hostOf(several), '')
    assert.equal(hostOf('not a url'), '')
    assert.throws(() => loadConfig({ NAMES_DATABASE_URL: several, NAMES_DATABASE_CA: CA }), {
      message: 'NAMES_DATABASE_CA needs NAMES_DATABASE_URL to name one host',
    })
    assert.equal(loadConfig({ NAMES_DATABASE_URL: several }).names.databaseCa, undefined, 'no CA, no check')
    assert.equal(
      loadConfig({ NAMES_DATABASE_URL: 'postgres://lunko_edge@[::1]:5432/lunko', NAMES_DATABASE_CA: CA }).names
        .databaseCa,
      CA,
    )
  })

  it('takes the CA in PEM, on many lines or on one with \\n, and stops at anything else without showing it', () => {
    assert.equal(loadConfig({}).names.databaseCa, undefined)
    assert.equal(loadConfig({ NAMES_DATABASE_CA: '  ' }).names.databaseCa, undefined)
    assert.equal(loadConfig({ NAMES_DATABASE_CA: CA }).names.databaseCa, CA)
    assert.equal(loadConfig({ NAMES_DATABASE_CA: CA.replace(/\n/g, '\\n') }).names.databaseCa, CA)
    for (const [value, what] of [
      ['not a certificate at all', 'text'],
      [LEAF, 'a certificate that is not a CA'],
      [CA.slice(0, 200), 'a cut certificate'],
    ] as const) {
      assert.throws(
        () => loadConfig({ NAMES_DATABASE_CA: value }),
        (error: Error) =>
          error.message === 'NAMES_DATABASE_CA must be the CA certificate of the database, in PEM' &&
          !error.message.includes(value.slice(0, 24)),
        what,
      )
    }
  })
})
