// A person may take their time in the wallet: reading a payment, finding the phone, unlocking it
// (A-06: the app waits at least two minutes). The Mobile Wallet Adapter bridge gives up on every
// wallet request after 90 seconds, a constant in its native code, so the app would call a slow but
// willing person a timeout. This sets that wait to three minutes on every prebuild, and stops the
// build when an update of the package moves the line, so the wait can never drop back unnoticed.
const fs = require('fs')
const path = require('path')
const { withDangerousMod } = require('expo/config-plugins')

const WAIT_MS = 180_000
const PACKAGE = '@solana-mobile/mobile-wallet-adapter-protocol'
const SOURCE = path.join(
  'android',
  'src',
  'main',
  'java',
  'com',
  'solanamobile',
  'mobilewalletadapter',
  'reactnative',
  'SolanaMobileWalletAdapterModule.kt',
)
const LINE = /private const val CLIENT_TIMEOUT_MS = (\d+)\b/

/** The bridge's source with the wallet wait set to `waitMs`; throws when the line is not there. */
function withWait(source, waitMs = WAIT_MS) {
  const found = source.match(LINE)
  if (!found) {
    throw new Error(`${PACKAGE}: CLIENT_TIMEOUT_MS not found; check plugins/with-wallet-wait.js against this version`)
  }
  return source.replace(LINE, `private const val CLIENT_TIMEOUT_MS = ${waitMs}`)
}

/** The bridge's folder, looked up in node_modules from `from` upwards (its exports hide package.json). */
function bridgeRoot(from) {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, 'node_modules', PACKAGE)
    if (fs.existsSync(path.join(candidate, 'package.json'))) return candidate
    if (path.dirname(dir) === dir) throw new Error(`${PACKAGE} is not installed`)
  }
}

function withWalletWait(config) {
  return withDangerousMod(config, [
    'android',
    (mod) => {
      const file = path.join(bridgeRoot(mod.modRequest.projectRoot), SOURCE)
      const contents = fs.readFileSync(file, 'utf8')
      const next = withWait(contents)
      if (next !== contents) fs.writeFileSync(file, next)
      return mod
    },
  ])
}

module.exports = withWalletWait
module.exports.withWait = withWait
module.exports.bridgeRoot = bridgeRoot
module.exports.SOURCE = SOURCE
module.exports.WAIT_MS = WAIT_MS
