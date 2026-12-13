// The native signer of the optional module in modules/practice-vault is linked only into a build with
// LUNKO_PQ=1: without the flag the build excludes the module from Expo autolinking, so the APK carries
// neither its code nor its signing library. Gradle reads the flag when it runs, as Metro does for the bundle
// (metro.config.js), so one environment variable decides both halves of a build.
//
// A store build never carries the module. app.config.ts refuses LUNKO_PQ=1 with the store's application id,
// and a native project made for that id (the `storePackage` prop) excludes the module for good: its Gradle
// run stops if the flag is set later, after prebuild, when app.config.ts no longer runs. The same project
// also stops a Gradle run whose environment is not a store build's: unless LUNKO_ANDROID_PACKAGE names the
// store's id (Gradle's bundle step inherits this environment, so Metro then makes a bundle for people),
// and when LUNKO_DEVICE_TOOLS=1 or LUNKO_LOCAL_CLEARTEXT=1 is set.
//
// A store build carries no private-rings wallet either (modules/private-rings, "Hidden"): its only screen
// lives among the device tools, which a build for people does not have, so its native library (Rust, with the
// TLS and compression crates it brings) stays out of the APK. Development builds keep it for the spike;
// src/adapters/rings/private-rings.ts answers "unavailable" without it, and account deletion skips its step.
//
// Nor does a store build carry the development client (app.config.ts runs its plugin with every setting off)
// or the speech recognition of the device tools' voice check: no JavaScript in a bundle for people reaches
// them (expo's own check for the launcher is optional), so their native modules stay out of the APK as well.
const { withSettingsGradle } = require('expo/config-plugins')

const { STORE_PACKAGE } = require('./store-build')

const MARKER = '// lunko: LUNKO_PQ flag'
const LINE = `${MARKER}
expoAutolinking.exclude = System.getenv('LUNKO_PQ')?.trim() == '1' ? [] : ['practice-vault']
`
/** The development client and the modules only it uses (npm ls: no other package needs them). */
const DEV_CLIENT_MODULES = [
  'expo-dev-client',
  'expo-dev-launcher',
  'expo-dev-menu',
  'expo-dev-menu-interface',
  'expo-json-utils',
  'expo-manifests',
  'expo-updates-interface',
]
/** Native modules a store build never links. */
const STORE_EXCLUDED = ['practice-vault', 'private-rings', ...DEV_CLIENT_MODULES, 'expo-speech-recognition']
/** The lines of a store project: its Gradle run stops on an environment that is not a store build's. */
function storeLines(storePackage = STORE_PACKAGE) {
  return `${MARKER}
if (System.getenv('LUNKO_PQ')?.trim() == '1') throw new GradleException('LUNKO_PQ=1 cannot go into a store build')
if (System.getenv('LUNKO_ANDROID_PACKAGE')?.trim() != '${storePackage}') throw new GradleException('This native project is a store build: set LUNKO_ANDROID_PACKAGE=${storePackage}')
if (System.getenv('LUNKO_DEVICE_TOOLS')?.trim() == '1') throw new GradleException('LUNKO_DEVICE_TOOLS=1 cannot go into a store build')
if (System.getenv('LUNKO_LOCAL_CLEARTEXT')?.trim() == '1') throw new GradleException('LUNKO_LOCAL_CLEARTEXT=1 cannot go into a store build')
expoAutolinking.exclude = [${STORE_EXCLUDED.map((name) => `'${name}'`).join(', ')}]
`
}
/** Lines this plugin wrote before, under any marker of ours: they are replaced, never doubled. */
const WRITTEN = /\n\/\/ lunko: [^\n]*flag\n(?:if \(System\.getenv[^\n]*\n)*expoAutolinking\.exclude = [^\n]*\n/

/** Puts the exclusion right after the plugins block, before autolinking runs; for good in a store project. */
function addExclusion(contents, store = false, storePackage = STORE_PACKAGE) {
  const clean = contents.replace(WRITTEN, '')
  const plugins = /plugins\s*\{[^}]*id\("expo-autolinking-settings"\)[^}]*\}\n/
  if (!plugins.test(clean))
    throw new Error('with-pq-flag: settings.gradle has no expo-autolinking-settings plugins block')
  return clean.replace(plugins, (block) => `${block}\n${store ? storeLines(storePackage) : LINE}`)
}

module.exports = function withPqFlag(config, { storePackage } = {}) {
  const store = Boolean(storePackage) && config.android?.package === storePackage
  return withSettingsGradle(config, (mod) => {
    mod.modResults.contents = addExclusion(mod.modResults.contents, store, storePackage)
    return mod
  })
}
module.exports.addExclusion = addExclusion
module.exports.STORE_EXCLUDED = STORE_EXCLUDED
