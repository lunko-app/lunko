// Connects to the registry the way Edge does and runs one query: run it before NAMES_DATABASE_CA goes
// into production, with that CA and NAMES_DATABASE_URL in the environment. With the CA, the database's
// certificate must chain to it and name the host of the URL, or the connection fails. It prints the
// outcome only, and on failure only the error's code: never the URL, the host, a credential or the
// certificate.
//
//   npm run check:database

import { loadConfig } from '../src/config.ts'
import { connect } from '../src/postgres.ts'

let names
try {
  // Only the database's two settings, read and checked as Edge reads them.
  names = loadConfig({
    NAMES_DATABASE_URL: process.env.NAMES_DATABASE_URL,
    NAMES_DATABASE_CA: process.env.NAMES_DATABASE_CA,
  }).names
} catch (error) {
  // Edge's setting errors name the setting, never its value.
  console.error(`failed: ${(error as Error).message}`)
  process.exit(2)
}
const url = names.databaseUrl
if (!url) {
  console.error('failed: NAMES_DATABASE_URL is not set')
  process.exit(2)
}
const ca = names.databaseCa ?? null
const sql = connect({ url, ca })
try {
  await sql`select 1 as ok`
  console.log(
    ca ? 'ok: encrypted, certificate and host checked against the CA' : 'ok: encrypted, certificate not checked',
  )
} catch (error) {
  // A TLS or Postgres code such as SELF_SIGNED_CERT_IN_CHAIN, ERR_TLS_CERT_ALTNAME_INVALID or 28P01;
  // a message could name the host.
  const code = (error as { code?: unknown }).code
  const kind = typeof code === 'string' && /^[A-Z0-9_]{3,64}$/.test(code) ? code : 'unknown'
  console.error(`failed: ${kind}`)
  process.exitCode = 1
} finally {
  await sql.end({ timeout: 5 }).catch(() => {})
}
