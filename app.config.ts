import type { ConfigContext, ExpoConfig } from 'expo/config'

// Build-time settings. None of these values is a secret: provider keys live only on the
// Lunko Edge server and never enter the app (see .env.example).
//
// LUNKO_IDENTITY_URI    https address the wallet shows during authorization; the sign-in
//                       domain is its host. Wallets end the session for a custom scheme.
//                       Defaults to our site; wallets check the app against
//                       /.well-known/assetlinks.json on this origin.
// LUNKO_EDGE_URL        Lunko Edge base URL (market data, RPC proxy, sign-in).
// LUNKO_XMTP_URL        messaging server URL. From an emulator or a phone on USB, forward
//                       the port: adb reverse tcp:5050 tcp:5050.
// LUNKO_XMTP_TEST_BOT   inbox id of the development test bot (server/xmtp: npm run bot).
//                       Optional; the messaging screen offers it as the default peer.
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

function readXmtpUrl(): string {
  const value = process.env.LUNKO_XMTP_URL?.trim() || 'http://127.0.0.1:5050'
  return new URL(value).toString().replace(/\/$/, '')
}

function readTestBotInbox(): string | undefined {
  const value = process.env.LUNKO_XMTP_TEST_BOT?.trim().toLowerCase()
  if (!value) return undefined
  if (!/^[0-9a-f]{64}$/.test(value)) {
    throw new Error('LUNKO_XMTP_TEST_BOT must be an inbox id: 64 hexadecimal characters')
  }
  return value
}

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'LUNKO',
  slug: 'lunko',
  scheme: 'lunko',
  version: '0.1.0',
  android: {
    ...config.android,
    // No backups or device transfers of app data: see plugins/with-no-backup.js.
    allowBackup: false,
    package: process.env.LUNKO_ANDROID_PACKAGE?.trim() || 'app.lunko.dev',
    versionCode: 1,
  },
  extra: {
    ...config.extra,
    edgeUrl: readEdgeUrl(),
    identityUri: readIdentityUri(),
    xmtpTestBot: readTestBotInbox(),
    xmtpUrl: readXmtpUrl(),
  },
  plugins: [
    ...(config.plugins ?? []),
    // The secure store's own backup rules are replaced by plugins/with-no-backup.js.
    ['expo-secure-store', { configureAndroidBackup: false }],
    './plugins/with-no-backup.js',
    // Google ML Kit's usage metrics never leave the phone: see plugins/with-no-telemetry.js.
    './plugins/with-no-telemetry.js',
    // "Share" from other apps: text, links and pictures open the share screen.
    [
      'expo-share-intent',
      { androidIntentFilters: ['text/*', 'image/*'], androidMultiIntentFilters: ['image/*'], disableIOS: true },
    ],
    // Speech recognition for the voice check; the app asks for on-device recognition only.
    [
      'expo-speech-recognition',
      {
        androidSpeechServicePackages: ['com.google.android.as', 'com.google.android.tts'],
        microphonePermission: 'LUNKO uses the microphone when you record a voice message.',
        speechRecognitionPermission: 'LUNKO turns voice messages into text on your phone.',
      },
    ],
    './plugins/with-cmake-object-path-max.js',
    // R8 in release builds, with keep rules for Mobile Wallet Adapter and the messaging bridge.
    './plugins/with-release-rules.js',
  ],
})
