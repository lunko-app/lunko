// When the person leaves the wallet with Back before it took the request, the Mobile Wallet Adapter
// bridge closes the half-made connection inside onActivityResult, on the main thread. That close
// holds the connection's lock and waits for the socket's lock; while the wallet is not answering,
// the socket's own thread holds its lock and waits for the connection's lock to report the failed
// try. The two wait for each other, the main thread never comes back and Android stops the app.
// This moves that one close to the bridge's background scope, so Back always returns to a working
// app, and stops the build when an update of the package changes the lines, so it is checked again.
const fs = require('fs')
const path = require('path')
const { withDangerousMod } = require('expo/config-plugins')
const { bridgeRoot, SOURCE } = require('./with-wallet-wait')

const PACKAGE = '@solana-mobile/mobile-wallet-adapter-protocol'
const CANCELLED = /("Local association cancelled by user"\s*\)\s*\)\s*\n)([ \t]*)localAssociation\.close\(\)/
const OFF_MAIN = 'this@SolanaMobileWalletAdapterModule.launch { localAssociation.close() }'

/** The bridge's source with the cancel close moved off the main thread; throws when the lines are not there. */
function withCancelOffMain(source) {
  if (source.includes(OFF_MAIN)) return source
  if (!CANCELLED.test(source)) {
    throw new Error(
      `${PACKAGE}: the cancel close was not found; check plugins/with-wallet-cancel.js against this version`,
    )
  }
  return source.replace(CANCELLED, `$1$2${OFF_MAIN}`)
}

function withWalletCancel(config) {
  return withDangerousMod(config, [
    'android',
    (mod) => {
      const file = path.join(bridgeRoot(mod.modRequest.projectRoot), SOURCE)
      const contents = fs.readFileSync(file, 'utf8')
      const next = withCancelOffMain(contents)
      if (next !== contents) fs.writeFileSync(file, next)
      return mod
    },
  ])
}

module.exports = withWalletCancel
module.exports.withCancelOffMain = withCancelOffMain
module.exports.OFF_MAIN = OFF_MAIN
