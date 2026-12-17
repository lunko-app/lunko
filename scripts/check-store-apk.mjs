// Checks a store APK (app.lunko) before anyone signs or ships it. CI runs it on the APK it builds
// (scripts/build-store-apk.sh); the same command checks a build made on a desk.
//
//   node scripts/check-store-apk.mjs <apk> [--signed-by <SHA-256 of the publisher certificate>]
//
// Without --signed-by the APK must carry no signature at all: only the publisher signs, with the store's
// key. With it, apksigner must verify the APK and name exactly that certificate. Reads the APK itself, the
// Android SDK's build tools (ANDROID_HOME) and package.json; prints one line per check, exits 1 on a failure.
import { spawnSync } from 'node:child_process'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { inflateRawSync } from 'node:zlib'

const ROOT = resolve(import.meta.dirname, '..')
const STORE_PACKAGE = 'app.lunko'
const STORE_ABI = 'arm64-v8a'
/** Native libraries on 16 KB memory pages: every loadable segment aligned to at least this. */
const PAGE = 16384
/**
 * The download: about 50 MB with compressed native libraries, against 112 MB when they were stored. The
 * budget leaves room for a release's growth and stops a build that loses the compression.
 */
const MAX_APK_BYTES = 60_000_000
/** Every permission the store build may ask for; a new one is a decision, and goes here first. */
const PERMISSIONS = [
  'android.permission.ACCESS_NETWORK_STATE',
  'android.permission.CAMERA',
  'android.permission.INTERNET',
  'android.permission.USE_BIOMETRIC',
  'android.permission.USE_FINGERPRINT',
  'android.permission.VIBRATE',
  `${STORE_PACKAGE}.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`,
]
/** Classes of the development client and of the device tools' speech recognition: none in a store build. */
const DEVELOPER_CLASSES = [
  'Lexpo/modules/devlauncher/',
  'Lexpo/modules/devmenu/',
  'Lexpo/interfaces/devmenu/',
  'Lexpo/modules/devclient/',
  'Lexpo/modules/speechrecognition/',
]
/** Provider keys and keyed addresses; the APK talks to Lunko Edge only. */
const KEY_PATTERNS =
  /AIza[0-9A-Za-z_-]{35}|CG-[0-9A-Za-z]{20,}|x-cg-(pro|demo)-api-key|api-key=[0-9A-Za-z-]{8,}|helius-rpc\.com\/\?|mainnet\.helius|quiknode\.pro|alchemy\.com\/v2\/[0-9A-Za-z]|sk_live_|sk_test_|-----BEGIN [A-Z ]*PRIVATE KEY|xox[abp]-[0-9A-Za-z-]+|ghp_[0-9A-Za-z]{30,}|eyJhbGciOi[0-9A-Za-z_-]{20,}\.[0-9A-Za-z_-]{20,}/g

const args = process.argv.slice(2)
const apkPath = args.find((arg) => !arg.startsWith('--'))
const signedAt = args.indexOf('--signed-by')
const signedBy = signedAt >= 0 ? args[signedAt + 1]?.replace(/[^0-9a-fA-F]/g, '').toLowerCase() : null
if (!apkPath || (signedAt >= 0 && !signedBy)) {
  console.error('usage: node scripts/check-store-apk.mjs <apk> [--signed-by <certificate SHA-256>]')
  process.exit(64)
}

const results = []
function check(name, ok, detail = '') {
  results.push(ok)
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  ·  ${detail}` : ''}`)
}

// --- The APK as a zip file -------------------------------------------------------------------------------

/** Central directory of a zip file (an APK is far below the sizes that need Zip64). */
function readZip(buf) {
  let end = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i
      break
    }
  }
  if (end < 0) throw new Error('not a zip file')
  const count = buf.readUInt16LE(end + 10)
  const directory = buf.readUInt32LE(end + 16)
  const entries = []
  let at = directory
  for (let n = 0; n < count; n += 1) {
    if (buf.readUInt32LE(at) !== 0x02014b50) throw new Error('broken central directory')
    const nameLength = buf.readUInt16LE(at + 28)
    entries.push({
      compressed: buf.readUInt32LE(at + 20),
      local: buf.readUInt32LE(at + 42),
      method: buf.readUInt16LE(at + 10),
      name: buf.toString('utf8', at + 46, at + 46 + nameLength),
      size: buf.readUInt32LE(at + 24),
    })
    at += 46 + nameLength + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32)
  }
  return { directory, entries }
}

function readEntry(buf, entry) {
  if (buf.readUInt32LE(entry.local) !== 0x04034b50) throw new Error(`broken local header: ${entry.name}`)
  const start = entry.local + 30 + buf.readUInt16LE(entry.local + 26) + buf.readUInt16LE(entry.local + 28)
  const data = buf.subarray(start, start + entry.compressed)
  return entry.method === 0 ? data : inflateRawSync(data)
}

/** Runs of printable ASCII, at least `min` long: enough to find class names, strings and addresses. */
function printable(bytes, min = 6) {
  const runs = []
  let start = -1
  for (let i = 0; i <= bytes.length; i += 1) {
    const c = i < bytes.length ? bytes[i] : 0
    if (c >= 0x20 && c < 0x7f) {
      if (start < 0) start = i
    } else if (start >= 0) {
      if (i - start >= min) runs.push(bytes.toString('latin1', start, i))
      start = -1
    }
  }
  return runs.join('\n')
}

/** The smallest alignment of the loadable segments of a 64-bit little-endian ELF file, or null. */
function loadAlignment(elf) {
  if (elf.length < 64 || elf.readUInt32BE(0) !== 0x7f454c46 || elf[4] !== 2 || elf[5] !== 1) return null
  const table = Number(elf.readBigUInt64LE(0x20))
  const size = elf.readUInt16LE(0x36)
  const count = elf.readUInt16LE(0x38)
  let smallest = Infinity
  for (let i = 0; i < count; i += 1) {
    const at = table + i * size
    if (elf.readUInt32LE(at) === 1) smallest = Math.min(smallest, Number(elf.readBigUInt64LE(at + 48)))
  }
  return Number.isFinite(smallest) ? smallest : null
}

// --- Android SDK tools -----------------------------------------------------------------------------------

function buildTools() {
  const sdk = process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT
  if (!sdk) throw new Error('ANDROID_HOME is not set')
  const versions = readdirSync(join(sdk, 'build-tools'))
    .filter((name) => /^\d+\.\d+\.\d+$/.test(name))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
  if (versions.length === 0) throw new Error('no build tools in the Android SDK')
  return join(sdk, 'build-tools', versions[versions.length - 1])
}

function tool(dir, name) {
  const windows = process.platform === 'win32'
  const file = join(dir, windows ? (name === 'apksigner' ? 'apksigner.bat' : `${name}.exe`) : name)
  return (...toolArgs) => {
    const run = file.endsWith('.bat')
      ? spawnSync(`"${file}" ${toolArgs.map((arg) => `"${arg}"`).join(' ')}`, { encoding: 'utf8', shell: true })
      : spawnSync(file, toolArgs, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    return { code: run.status, out: `${run.stdout ?? ''}${run.stderr ?? ''}` }
  }
}

// --- The checks ------------------------------------------------------------------------------------------

const buf = readFileSync(apkPath)
const zip = readZip(buf)
const byName = new Map(zip.entries.map((entry) => [entry.name, entry]))
const tools = buildTools()
const aapt2 = tool(tools, 'aapt2')
const zipalign = tool(tools, 'zipalign')
const apksigner = tool(tools, 'apksigner')
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))
const config = JSON.parse(readEntry(buf, byName.get('assets/app.config')).toString('utf8'))

console.log(`APK ${apkPath}  ·  ${statSync(apkPath).size.toLocaleString('en')} bytes  ·  build tools ${tools}`)

const badging = aapt2('dump', 'badging', apkPath).out
const manifest = aapt2('dump', 'xmltree', '--file', 'AndroidManifest.xml', apkPath).out
const packageLine = badging.match(/^package: name='([^']+)' versionCode='(\d+)' versionName='([^']+)'/m)
check('package is the store id', packageLine?.[1] === STORE_PACKAGE, packageLine?.[1] ?? 'no package line')
check(
  'version matches package.json and app.config.ts',
  packageLine?.[3] === pkg.version &&
    packageLine?.[3] === config.version &&
    Number(packageLine?.[2]) === config.android?.versionCode,
  `${packageLine?.[3]} (${packageLine?.[2]}); package.json ${pkg.version}; config ${config.version} (${config.android?.versionCode})`,
)

// Signature.
const signatureFiles = zip.entries.filter((entry) =>
  /^META-INF\/(MANIFEST\.MF|[^/]+\.(SF|RSA|DSA|EC))$/.test(entry.name),
)
const signingBlock = buf.toString('latin1', zip.directory - 16, zip.directory) === 'APK Sig Block 42'
if (signedBy === null) {
  check(
    'unsigned: only the publisher signs',
    signatureFiles.length === 0 && !signingBlock,
    `${signatureFiles.length} signature files, signing block ${signingBlock ? 'present' : 'absent'}`,
  )
} else {
  const verified = apksigner('verify', '--print-certs', '-v', apkPath)
  const digests = [...new Set([...verified.out.matchAll(/certificate SHA-256 digest: ([0-9a-f]+)/g)].map((m) => m[1]))]
  const debug = /CN=Android Debug/.test(verified.out)
  check(
    'signed with the publisher certificate',
    verified.code === 0 && digests.length === 1 && digests[0] === signedBy && !debug,
    `apksigner exit ${verified.code}; ${digests.join(', ') || 'no certificate'}${debug ? '; DEBUG CERTIFICATE' : ''}`,
  )
}

// Permissions: exactly the list.
const asked = [
  ...new Set([...badging.matchAll(/^uses-permission(?:-sdk-23)?: name='([^']+)'/gm)].map((m) => m[1])),
].sort()
const wakeBuild = Number(packageLine?.[2]) >= 10 && Number(config.android?.versionCode) >= 10
if (wakeBuild) {
  PERMISSIONS.push(
    'android.permission.POST_NOTIFICATIONS',
    'android.permission.WAKE_LOCK',
    'com.google.android.c2dm.permission.RECEIVE',
  )
  const tags = manifest
    .split('E: meta-data')
    .slice(1)
    .map((block) => block.split('E: ')[0])
  const flag = (name, value) =>
    tags.some((tag) => tag.includes('"' + name + '"') && tag.includes('android:value') && tag.includes('=' + value))
  check(
    'registration requires consent and analytics are disabled',
    flag('firebase_messaging_auto_init_enabled', false) &&
      flag('firebase_analytics_collection_deactivated', true) &&
      flag('firebase_analytics_collection_enabled', false) &&
      !manifest.includes('com.google.firebase.provider.FirebaseInitProvider') &&
      !manifest.includes('CctBackendFactory'),
    'manual initialization, no telemetry backend',
  )
  for (const service of ['SignalService', 'SyncService']) {
    const entry = manifest
      .split('E: service')
      .slice(1)
      .map((block) => block.split('E: ')[0])
      .find((tag) => tag.includes('app.lunko.wake.' + service))
    check(service + ' is private', Boolean(entry && /android:exported.*=false/.test(entry)), 'internal service')
  }
}
const extra = asked.filter((name) => !PERMISSIONS.includes(name))
const missing = PERMISSIONS.filter((name) => !asked.includes(name))
check(
  'permissions are exactly the store list',
  extra.length === 0 && missing.length === 0,
  extra.length || missing.length
    ? `new: ${extra.join(', ') || '-'}; gone: ${missing.join(', ') || '-'}`
    : `${asked.length}`,
)

// Manifest flags.
const attribute = (name) => manifest.match(new RegExp(`android:${name}\\([^)]*\\)=([^\\s]+)`))?.[1] ?? null
const debuggable = attribute('debuggable')
const cleartext = attribute('usesCleartextTraffic')
check('not debuggable', debuggable === null || debuggable === 'false', `debuggable=${debuggable ?? 'absent'}`)
check(
  'no plain-text traffic',
  cleartext === null || cleartext === 'false',
  `usesCleartextTraffic=${cleartext ?? 'absent'}`,
)
check('no backups', attribute('allowBackup') === 'false', `allowBackup=${attribute('allowBackup') ?? 'absent'}`)

// Native libraries: one architecture, compressed, 16 KB pages.
const libraries = zip.entries.filter((entry) => entry.name.startsWith('lib/') && entry.name.endsWith('.so'))
const abis = [...new Set(libraries.map((entry) => entry.name.split('/')[1]))]
check('arm64 only', abis.length === 1 && abis[0] === STORE_ABI, abis.join(', '))
const stored = libraries.filter((entry) => entry.method !== 8)
check(
  'native libraries compressed in the download',
  stored.length === 0 && attribute('extractNativeLibs') === 'true',
  `${libraries.length - stored.length}/${libraries.length} compressed; extractNativeLibs=${attribute('extractNativeLibs') ?? 'absent'}`,
)
const misaligned = libraries.filter((entry) => (loadAlignment(readEntry(buf, entry)) ?? 0) < PAGE)
check(
  `native libraries on ${PAGE / 1024} KB pages`,
  misaligned.length === 0,
  misaligned.length ? misaligned.map((entry) => entry.name).join(', ') : `${libraries.length} libraries`,
)
const aligned = zipalign('-c', '-P', '16', '-v', '4', apkPath)
check('zipalign -c -P 16 -v 4', aligned.code === 0, aligned.out.trim().split('\n').pop())

// No development client, no device tools.
const dexText = zip.entries
  .filter((entry) => /^classes\d*\.dex$/.test(entry.name))
  .map((entry) => printable(readEntry(buf, entry)))
  .join('\n')
const bundleText = printable(readEntry(buf, byName.get('assets/index.android.bundle')))
const developerHits = DEVELOPER_CLASSES.filter((prefix) => dexText.includes(prefix))
const clientInManifest = /exp\+|EXDevMenu|devlauncher|devmenu/i.test(manifest)
check(
  'no development client',
  developerHits.length === 0 && !clientInManifest,
  developerHits.length || clientInManifest
    ? `dex: ${developerHits.join(', ') || '-'}; manifest: ${clientInManifest ? 'launcher scheme or menu' : '-'}`
    : 'manifest and code clean',
)
const flags = config.extra?.buildFlags ?? {}
const devIds = bundleText.match(/app\.lunko\.(dev|preview)\b/g) ?? []
check(
  'a build for people: no device tools, no samples, no optional module',
  config.extra?.deviceTools === false &&
    flags.deviceTools === false &&
    flags.community === false &&
    flags.pq === false &&
    config.extra?.xmtpTestBot === undefined &&
    devIds.length === 0,
  `deviceTools=${config.extra?.deviceTools} community=${flags.community} pq=${flags.pq} testBot=${config.extra?.xmtpTestBot ?? 'none'} dev ids=${devIds.length}`,
)
// The phone's app: the computer's app has a route tree of its own (src/desktop/app), and app.config.ts
// switches to it with LUNKO_DESKTOP=1 or LUNKO_FLAVOR=desktop. Whatever set it, a store APK never has it.
const routerRoot = config.extra?.router?.root
check(
  "the phone's app, not the computer's",
  flags.desktop === false && flags.flavor !== 'desktop' && !/(^|[\\/])desktop([\\/]|$)/.test(String(routerRoot ?? '')),
  `desktop=${flags.desktop} flavor=${flags.flavor} router root=${routerRoot ?? 'default'}`,
)
const servers = ['edgeUrl', 'xmtpUrl', 'identityUri'].map((key) => [key, config.extra?.[key]])
check(
  'servers over https only',
  servers.every(([, url]) => typeof url === 'string' && url.startsWith('https://')) && !config.extra?.marketEdgeUrl,
  servers.map(([key, url]) => `${key}=${url}`).join(' '),
)

// No embedded service configuration. Only the notification build contains the messaging transport.
const resourcesText = printable(readEntry(buf, byName.get('resources.arsc')))
const firebase = [
  ...(dexText.match(wakeBuild ? /firebaseio\.com/g : /firebaseio\.com|fcm\.googleapis\.com/g) ?? []),
  ...(bundleText.match(/firebaseio\.com|fcm\.googleapis\.com/g) ?? []),
  ...(resourcesText.match(/google_app_id|gcm_defaultSenderId/g) ?? []),
]
check(
  wakeBuild ? 'no bundled Firebase configuration or direct JS push endpoint' : 'no Firebase services or FCM',
  firebase.length === 0,
  firebase.length ? [...new Set(firebase)].join(', ') : '0',
)
const keys = `${dexText}\n${bundleText}\n${resourcesText}`.match(KEY_PATTERNS) ?? []
check('no provider keys or keyed addresses', keys.length === 0, keys.length ? `${keys.length} hits` : '0')

// Size.
const size = statSync(apkPath).size
check(`download within ${(MAX_APK_BYTES / 1e6).toFixed(0)} MB`, size <= MAX_APK_BYTES, `${(size / 1e6).toFixed(2)} MB`)
const groups = new Map()
for (const entry of zip.entries) {
  const name = entry.name.startsWith('lib/')
    ? 'native libraries'
    : /^classes\d*\.dex$/.test(entry.name)
      ? 'code (dex)'
      : entry.name === 'assets/index.android.bundle'
        ? 'JavaScript (Hermes)'
        : entry.name.startsWith('res/') || entry.name === 'resources.arsc'
          ? 'resources'
          : entry.name.startsWith('assets/')
            ? 'other assets'
            : 'other'
  const group = groups.get(name) ?? { compressed: 0, files: 0, size: 0 }
  group.compressed += entry.compressed
  group.size += entry.size
  group.files += 1
  groups.set(name, group)
}
console.log('\nSize in the download (MB, as packed · unpacked · files)')
for (const [name, group] of [...groups].sort((a, b) => b[1].compressed - a[1].compressed)) {
  console.log(
    `  ${name.padEnd(22)} ${(group.compressed / 1e6).toFixed(2).padStart(7)} ${(group.size / 1e6).toFixed(2).padStart(8)} ${String(group.files).padStart(6)}`,
  )
}
const failed = results.filter((ok) => !ok).length
console.log(`\n${failed === 0 ? 'ALL PASS' : `${failed} FAILED`}  ·  ${results.length} checks`)
process.exit(failed > 0 ? 1 : 0)
