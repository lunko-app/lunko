// Release builds run R8 (code shrinking and obfuscation). Wallet sessions over Mobile Wallet
// Adapter break when R8 renames or removes the adapter's classes, so they are kept whole, and
// so is the messaging SDK's Java bridge, whose methods its native library calls by name.
// Google ML Kit (on-device translation and language identification) creates its parts by
// reflection from class names listed in the manifest: without these rules R8 strips their
// constructors, the parts are never registered, and every translation fails in a release build.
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
# Google ML Kit: component registrars found by name, and the classes its native code calls.
-keep class * implements com.google.firebase.components.ComponentRegistrar { *; }
-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.internal.mlkit_** { *; }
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
      // Our block always ends the file: replace it, so a changed rule reaches an existing project.
      const index = contents.indexOf(MARKER)
      const base = index === -1 ? contents : contents.slice(0, index).trimEnd() + '\n'
      const next = base + RULES
      if (next !== contents) fs.writeFileSync(file, next)
      return mod
    },
  ])
}
