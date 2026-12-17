import type { ConfigContext, ExpoConfig } from 'expo/config'

import { assertStoreBuild, isPeopleBuild, STORE_PACKAGE } from './plugins/store-build'

// Build-time settings. None of these values is a secret: provider keys live only on the
// Lunko Edge server and never enter the app (see .env.example).
//
// LUNKO_IDENTITY_URI    https address the wallet shows during authorization; the sign-in
//                       domain is its host. Wallets end the session for a custom scheme.
//                       Defaults to our site; wallets check the app against
//                       /.well-known/assetlinks.json on this origin.
// LUNKO_EDGE_URL        Lunko Edge base URL (sign-in, @handles, market data, RPC proxy).
//                       Defaults to our hosted Edge.
// LUNKO_MARKET_EDGE_URL Development only: market data and swap quotes from another Edge, such as
//                       a local one with routes the hosted Edge does not have yet. Sign-in,
//                       @names and messaging tokens stay on LUNKO_EDGE_URL. From an emulator or a
//                       phone on USB: adb reverse tcp:8787 tcp:8787.
// LUNKO_XMTP_URL        messaging server URL. Defaults to our hosted server, which accepts
//                       tokens from our hosted Edge only: a local Edge needs the local server
//                       too. From an emulator or a phone on USB: adb reverse tcp:5050 tcp:5050.
// LUNKO_XMTP_TEST_BOT   inbox id of the development test bot (server/xmtp: npm run bot).
//                       Optional; the messaging screen offers it as the default peer.
//                       Refused with the store's id.
// LUNKO_MIA_INBOX       inbox id of Mia, the demo contact. Defaults to Mia on our hosted
//                       server; a local Mia (server/xmtp: npm run mia) prints her own.
//                       Refused with the store's id: a store build knows only the hosted Mia.
// LUNKO_ANDROID_PACKAGE application id. Development builds use the `.dev` id so that they
//                       can sit next to a release build on the same phone. `app.lunko` is the id
//                       of a build for a store: every store build carries it, and it alone makes
//                       a build for people (no device tools, see below) without the development
//                       client (its scheme, menu and native modules). With it this file stops
//                       on LUNKO_DEVICE_TOOLS=1, LUNKO_LOCAL_CLEARTEXT=1, LUNKO_PQ=1,
//                       LUNKO_DESKTOP, LUNKO_FLAVOR=desktop, LUNKO_MARKET_EDGE_URL,
//                       LUNKO_XMTP_TEST_BOT, LUNKO_MIA_INBOX or a server
//                       address that is not https, also when the value comes from a .env file
//                       (plugins/store-build.js), and the native project made for it stops a
//                       Gradle run whose environment says otherwise (plugins/with-pq-flag.js).
// LUNKO_DEVICE_TOOLS    `0` makes a build for people: its bundle carries no device check screens
//                       (Tools tab, network settings) and no developer mode (metro.config.js).
//                       By default a build with another id carries them behind developer mode,
//                       off until seven quick taps on the version line in Settings.
// LUNKO_FLAVOR          target build flavor: `seeker` (default), `play`, `ios` or `desktop`.
//                       `desktop` is refused with the store's id, like LUNKO_DESKTOP.
// LUNKO_SAFE            `1` enables the Vault ("Safe" / Squads Smart Account) module gate.
// LUNKO_PQ              `1` adds the optional module in modules/practice-vault: its screens, words
//                       and native signer. Off by default: a build without it carries none of them
//                       (metro.config.js, plugins/with-pq-flag.js). Never in a store build: this
//                       file refuses it with the store's id, and the native project made for that
//                       id stops a Gradle run that has it.
// LUNKO_DESKTOP         `1` builds the desktop / extension companion surface,
//                       forcing the device role to `companion_no_money_keys`, with the route tree
//                       in src/desktop/app (scripts/desktop.mjs sets it for its own steps only).
//                       Never in a store build: any value but 0 is refused with the store's id.
// LUNKO_COMMUNITY       `1` shows the community preview: sample spaces and channels, the voice room
//                       and the Moments strip. Off by default: a build without it shows none of
//                       them, because they are samples and not yet a working feature. Never in a
//                       store build: refused with the store's id.
// LUNKO_LOCAL_CLEARTEXT `1` lets a release build reach Edge and the messaging server on a
//                       computer over `adb reverse` (plain HTTP to localhost only; see
//                       plugins/with-local-cleartext.js). Never for a build that leaves our hands:
//                       refused with the store's id.
const DEFAULT_IDENTITY_URI = 'https://lunko.app'
/** The development client: app.json lists its plugin, with its menu settings, for development builds. */
const DEV_CLIENT_PLUGIN = 'expo-dev-client'
const DEVELOPMENT_PACKAGE = 'app.lunko.dev'
const BUILD_FLAVORS = ['seeker', 'play', 'ios', 'desktop'] as const
type BuildFlavor = (typeof BUILD_FLAVORS)[number]

// Our hosted servers: a build without settings works against them out of the box.
const HOSTED_EDGE_URL = 'https://lunko-edge.vercel.app'
const HOSTED_XMTP_URL = 'https://lunko-xmtp.fly.dev'
const HOSTED_MIA_INBOX = '569cfa97195797ca8fdedd5cbf5b958d868859e897b016210423b5371ea4a052'

function readIdentityUri(): string {
  const value = process.env.LUNKO_IDENTITY_URI?.trim() || DEFAULT_IDENTITY_URI
  const url = new URL(value)
  if (url.protocol !== 'https:') {
    throw new Error(`LUNKO_IDENTITY_URI must use https, got "${url.protocol}"`)
  }
  return url.origin
}

function readAndroidPackage(): string {
  // A store build stops here when the environment carries anything a store build must not have.
  assertStoreBuild(process.env)
  return process.env.LUNKO_ANDROID_PACKAGE?.trim() || DEVELOPMENT_PACKAGE
}

function readEdgeUrl(): string {
  const value = process.env.LUNKO_EDGE_URL?.trim() || HOSTED_EDGE_URL
  return new URL(value).toString().replace(/\/$/, '')
}

function readMarketEdgeUrl(): string | undefined {
  const value = process.env.LUNKO_MARKET_EDGE_URL?.trim()
  return value ? new URL(value).toString().replace(/\/$/, '') : undefined
}

function readXmtpUrl(): string {
  const value = process.env.LUNKO_XMTP_URL?.trim() || HOSTED_XMTP_URL
  return new URL(value).toString().replace(/\/$/, '')
}

function readInboxId(name: 'LUNKO_XMTP_TEST_BOT' | 'LUNKO_MIA_INBOX'): string | undefined {
  const value = process.env[name]?.trim().toLowerCase()
  if (!value) return undefined
  if (!/^[0-9a-f]{64}$/.test(value)) {
    throw new Error(`${name} must be an inbox id: 64 hexadecimal characters`)
  }
  return value
}

type ConfigPlugin = NonNullable<ExpoConfig['plugins']>[number]

const pluginName = (plugin: ConfigPlugin) => (Array.isArray(plugin) ? plugin[0] : plugin)

/**
 * A store build's development client plugin: every setting off, so it adds no launcher scheme and no menu
 * settings. Left out, `expo prebuild` would apply it by itself, with the launcher scheme on.
 */
const STORE_DEV_CLIENT_PLUGIN: ConfigPlugin = [DEV_CLIENT_PLUGIN, { addGeneratedScheme: false }]

function readBuildFlags(androidPackage: string) {
  // The store's id is a build for people without any variable; metro.config.js reads it the same way.
  const deviceTools = !isPeopleBuild({ ...process.env, LUNKO_ANDROID_PACKAGE: androidPackage })
  const safe = process.env.LUNKO_SAFE?.trim() === '1'
  const pq = process.env.LUNKO_PQ?.trim() === '1'
  const community = process.env.LUNKO_COMMUNITY?.trim() === '1'
  const desktopEnv = process.env.LUNKO_DESKTOP?.trim() === '1'
  const rawFlavor = process.env.LUNKO_FLAVOR?.trim().toLowerCase()

  let flavor: BuildFlavor
  if (rawFlavor) {
    if (!(BUILD_FLAVORS as readonly string[]).includes(rawFlavor)) {
      throw new Error(`LUNKO_FLAVOR must be one of ${BUILD_FLAVORS.join(', ')}, got "${rawFlavor}"`)
    }
    flavor = rawFlavor as BuildFlavor
  } else {
    flavor = desktopEnv ? 'desktop' : 'seeker'
  }

  if (androidPackage === STORE_PACKAGE && pq) {
    throw new Error(
      `LUNKO_PQ=1 cannot go into a store build: ${STORE_PACKAGE} is the store's application id. ` +
        `Build the optional module with ${DEVELOPMENT_PACKAGE}.`,
    )
  }

  return {
    community,
    desktop: desktopEnv || flavor === 'desktop',
    deviceTools,
    flavor,
    pq,
    safe,
  }
}

// The computer's window has a route tree of its own: only the screens that work there, so a desktop
// bundle carries no chats, wallet or phone-only screen at all. It is one page that the desktop shell
// loads from its own files (no static pages to render ahead).
const DESKTOP_ROUTER_ROOT = 'src/desktop/app'

export default ({ config }: ConfigContext): ExpoConfig => {
  const androidPackage = readAndroidPackage()
  const buildFlags = readBuildFlags(androidPackage)
  const deviceTools = buildFlags.deviceTools
  const store = androidPackage === STORE_PACKAGE
  const desktopSurface = buildFlags.desktop

  return {
    ...config,
    ...(desktopSurface ? { web: { ...config.web, output: 'single' as const } } : {}),
    name: 'LUNKO',
    slug: 'lunko',
    scheme: 'lunko',
    // Release 1.3.0, versionCode 9 (9 is an internal build; the store gets 10 after the notifications): the recovery
    // key as a secret of its own that brings the same chats back on a new phone and signs a stolen one out, the list
    // of devices, and the first message after a return reaching the phone.
    // 1.2.0 (8) brought a faster start, the app lock, the hiding bar and a chat by exact @name; 1.1.1 (6) the first
    // recovery key; 1.1.0 (5) My LUNKO, Saved, a stock as money and money commands in chats.
    version: '1.3.0',
    android: {
      ...config.android,
      // No backups or device transfers of app data: see plugins/with-no-backup.js.
      allowBackup: false,
      // A build for people records no sound (see expo-speech-recognition below): the manifest says so
      // even when android/ comes from an earlier prebuild that still had the permission.
      // app.json blocks the overlay permission; this adds to that list, never replaces it.
      // Screenshots for feedback come from the system photo picker, which needs no permission: the
      // storage permissions expo-image-picker's manifest declares for old Androids never reach LUNKO's.
      blockedPermissions: [
        ...(config.android?.blockedPermissions ?? []),
        ...(deviceTools ? [] : ['android.permission.RECORD_AUDIO']),
        'android.permission.READ_EXTERNAL_STORAGE',
        'android.permission.WRITE_EXTERNAL_STORAGE',
      ],
      // An invite link (https://lunko.app/i/…) opens LUNKO itself where it is installed, from any messenger or
      // browser. Android checks the site's /.well-known/assetlinks.json for this package and signing key; a
      // build whose key is not listed there still opens the link through the site's «Open chat» button.
      // Only the bare domain: www redirects to it, and on Android 11 and older one host that fails the check
      // fails the whole filter.
      intentFilters: [
        {
          action: 'VIEW',
          autoVerify: true,
          category: ['BROWSABLE', 'DEFAULT'],
          data: [{ host: 'lunko.app', pathPrefix: '/i/', scheme: 'https' }],
        },
      ],
      package: androidPackage,
      versionCode: 9,
    },
    extra: {
      ...config.extra,
      ...(desktopSurface ? { router: { ...config.extra?.router, root: DESKTOP_ROUTER_ROOT } } : {}),
      buildFlags,
      deviceTools,
      edgeUrl: readEdgeUrl(),
      marketEdgeUrl: readMarketEdgeUrl(),
      identityUri: readIdentityUri(),
      miaInbox: readInboxId('LUNKO_MIA_INBOX') ?? HOSTED_MIA_INBOX,
      // Mia on our hosted server is Mia in every build, also one that talks to a local Mia.
      hostedMiaInbox: HOSTED_MIA_INBOX,
      xmtpTestBot: readInboxId('LUNKO_XMTP_TEST_BOT'),
      xmtpUrl: readXmtpUrl(),
    },
    plugins: [
      // A store build has no development client: its native modules stay out of the store project
      // (plugins/with-pq-flag.js), and its plugin runs with every setting off.
      ...(store ? [STORE_DEV_CLIENT_PLUGIN] : []),
      ...(config.plugins ?? []).filter((plugin) => !store || pluginName(plugin) !== DEV_CLIENT_PLUGIN),
      // The secure store's own backup rules are replaced by plugins/with-no-backup.js.
      ['expo-secure-store', { configureAndroidBackup: false }],
      './plugins/with-no-backup.js',
      // Google ML Kit's usage metrics never leave the phone: see plugins/with-no-telemetry.js.
      './plugins/with-no-telemetry.js',
      // "Share" from other apps opens the Lens: texts and links only. Reading a screenshot comes later,
      // so LUNKO does not offer itself for pictures yet.
      ['expo-share-intent', { androidIntentFilters: ['text/*'], disableIOS: true }],
      // The Lens camera reads QR codes in the app's own window; it never records sound.
      [
        'expo-camera',
        {
          barcodeScannerEnabled: true,
          cameraPermission: 'LUNKO uses the camera to scan QR codes.',
          microphonePermission: false,
          recordAudioAndroid: false,
        },
      ],
      './plugins/with-camera-qr-only.js',
      // Speech recognition for the voice check in the device tools; the app asks for on-device
      // recognition only. A build for people has no such screen, so it asks for no microphone.
      ...(deviceTools
        ? [
            [
              'expo-speech-recognition',
              {
                androidSpeechServicePackages: ['com.google.android.as', 'com.google.android.tts'],
                microphonePermission: 'LUNKO uses the microphone when you record a voice message.',
                speechRecognitionPermission: 'LUNKO turns voice messages into text on your phone.',
              },
            ] as [string, Record<string, unknown>],
          ]
        : []),
      './plugins/with-cmake-object-path-max.js',
      // The optional module's native signer is linked only with LUNKO_PQ=1, read when Gradle runs; never
      // into a native project made for the store's id.
      ['./plugins/with-pq-flag.js', { storePackage: STORE_PACKAGE }],
      // A store project builds for arm64 phones only (plugins/with-store-abi.js), packs its native libraries
      // compressed, for half the download (plugins/with-store-packaging.js), and leaves its release APK unsigned
      // for the publisher, with a bundle made afresh (plugins/with-store-release.js).
      ['./plugins/with-store-abi.js', { storePackage: STORE_PACKAGE }],
      ['./plugins/with-store-packaging.js', { storePackage: STORE_PACKAGE }],
      ['./plugins/with-store-release.js', { storePackage: STORE_PACKAGE }],
      // R8 in release builds, with keep rules for Mobile Wallet Adapter and the messaging bridge.
      './plugins/with-release-rules.js',
      // The wallet may take three minutes, not the adapter's 90 seconds.
      './plugins/with-wallet-wait.js',
      // Back from a wallet that has not taken the request never stops the app.
      './plugins/with-wallet-cancel.js',
      // Never with the store's id: readAndroidPackage stops such a config first.
      ...(process.env.LUNKO_LOCAL_CLEARTEXT?.trim() === '1' ? ['./plugins/with-local-cleartext.js'] : []),
    ],
  }
}
