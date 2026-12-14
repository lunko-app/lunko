// How every store reaches the registry's Postgres. It is hosted behind a transaction pooler: no
// prepared statements, one connection per store and instance, short timeouts. The connection is always
// encrypted. With the database's CA certificate (`NAMES_DATABASE_CA`) the server's certificate must
// also chain to that CA and name the host Edge dialled, so nobody on the way can stand in for the
// database (README «Database»).

import { checkServerIdentity, type PeerCertificate } from 'node:tls'

import postgres from 'postgres'

/** Where the registry is, and the CA its certificate must chain to (null: encrypted, not checked). */
export interface Database {
  url: string
  ca: string | null
}

/** The TLS of a checked connection: the CA to chain to, and the check of the host's name. */
export interface CheckedTls {
  ca: string
  rejectUnauthorized: true
  checkServerIdentity: (name: string, cert: PeerCertificate) => Error | undefined
}

/** The one host of a database URL, an IPv6 address without its brackets; '' when it names none or several. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^\[(.*)\]$/, '$1')
  } catch {
    return ''
  }
}

/**
 * The TLS of a connection: encrypted always; with `ca`, the certificate must chain to it and name
 * `host`. postgres.js hands TLS the host only when it is a name, and Node then checks the certificate
 * of an IP address as if it were `localhost`: so the check is pinned to the URL's host. No host
 * matches no certificate.
 */
export function tlsOf(ca: string | null, host: string): 'require' | CheckedTls {
  if (!ca) return 'require'
  return {
    ca,
    rejectUnauthorized: true,
    checkServerIdentity: (_name, cert) =>
      host ? checkServerIdentity(host, cert) : new Error('the database URL names no single host'),
  }
}

/** How a connection may differ from the stores' own. */
export interface ConnectOptions {
  /** How long connecting may take before it fails (10 s for the stores). */
  connectTimeoutSeconds?: number
  /** Every query and its parameters: the database tests only, never Edge itself. */
  debug?: (connection: number, query: string, parameters: unknown[]) => void
}

/** A connection to the registry. A bare URL is encrypted without a check (the database tests). */
export function connect(target: Database | string, options: ConnectOptions = {}) {
  const { url, ca } = typeof target === 'string' ? { url: target, ca: null } : target
  return postgres(url, {
    connect_timeout: options.connectTimeoutSeconds ?? 10,
    ...(options.debug ? { debug: options.debug } : {}),
    idle_timeout: 20,
    max: 1,
    prepare: false,
    ssl: tlsOf(ca, hostOf(url)),
  })
}
