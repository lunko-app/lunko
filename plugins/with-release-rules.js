// Release builds run R8 (code shrinking and obfuscation). Wallet sessions over Mobile Wallet
// Adapter break when R8 renames or removes the adapter's classes, so they are kept whole, and
// so is the messaging SDK's Java bridge, whose methods its native library calls by name.
const fs = require('fs')
const path = require('path')
const { withDangerousMod, withGradleProperties } = require('expo/config-plugins')

const MARKER = '# lunko: release keep rules'
const RULES = `
${MARKER}
# Mobile Wallet Adapter and the Seeker wallet libraries.
-keep class com.solana.mobilewalletadapter.** { *; }
-keep class com.solanamobile.** { *; }
# Messaging SDK bridge (JNI).
-keep class org.xmtp.reactnative.** { *; }
`

function setProperty(properties, key, value) {
  const existing = properties.find((item) => item.type === 'property' && item.key === key)
  if (existing) existing.value = value
  else properties.push({ key, type: 'property', value })
}

module.exports = function withReleaseRules(config) {
  config = withGradleProperties(config, (mod) => {
    setProperty(mod.modResults, 'android.enableMinifyInReleaseBuilds', 'true')
    setProperty(mod.modResults, 'android.enableShrinkResourcesInReleaseBuilds', 'true')
    return mod
  })
  return withDangerousMod(config, [
    'android',
    (mod) => {
      const file = path.join(mod.modRequest.platformProjectRoot, 'app', 'proguard-rules.pro')
      const contents = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''
      if (!contents.includes(MARKER)) fs.writeFileSync(file, contents + RULES)
      return mod
    },
  ])
}
