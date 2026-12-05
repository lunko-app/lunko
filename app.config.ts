import type { ConfigContext, ExpoConfig } from 'expo/config'

// Build-time settings. None of these values is a secret: provider keys live only on the
// Lunko Edge server and never enter the app (see .env.example).
//
// LUNKO_IDENTITY_URI    https address the wallet shows during authorization; the sign-in
//                       domain is its host. Wallets end the session for a custom scheme.
//                       Defaults to our site; wallets check the app against
//                       /.well-known/assetlinks.json on this origin.
// LUNKO_EDGE_URL        Lunko Edge base URL (market data, RPC proxy, sign-in).
// LUNKO_ANDROID_PACKAGE application id. Development builds use the `.dev` id so that they
//                       can sit next to a release build on the same phone.
const DEFAULT_IDENTITY_URI = 'https://lunko.app'

function readIdentityUri(): string {
  const value = process.env.LUNKO_IDENTITY_URI?.trim() || DEFAULT_IDENTITY_URI
  const url = new URL(value)
  if (url.protocol !== 'https:') {
    throw new Error(`LUNKO_IDENTITY_URI must use https, got "${url.protocol}"`)
  }
  return url.origin
}

function readEdgeUrl(): string {
  const value = process.env.LUNKO_EDGE_URL?.trim() || 'http://localhost:8787'
  return new URL(value).toString().replace(/\/$/, '')
}

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'LUNKO',
  slug: 'lunko',
  scheme: 'lunko',
  version: '0.1.0',
  android: {
    ...config.android,
    package: process.env.LUNKO_ANDROID_PACKAGE?.trim() || 'app.lunko.dev',
    versionCode: 1,
  },
  extra: {
    ...config.extra,
    edgeUrl: readEdgeUrl(),
    identityUri: readIdentityUri(),
  },
  plugins: [...(config.plugins ?? []), './plugins/with-cmake-object-path-max.js'],
})
