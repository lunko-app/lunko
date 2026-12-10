// The native signer of the optional module in modules/practice-vault is linked only into a build with
// LUNKO_PQ=1: without the flag the build excludes the module from Expo autolinking, so the APK carries
// neither its code nor its signing library. Gradle reads the flag when it runs, as Metro does for the bundle
// (metro.config.js), so one environment variable decides both halves of a build.
//
// A store build never carries the module. app.config.ts refuses LUNKO_PQ=1 with the store's application id,
// and a native project made for that id (the `storePackage` prop) excludes the module for good: its Gradle
// run stops if the flag is set later, after prebuild, when app.config.ts no longer runs.
//
// A store build carries no private-rings wallet either (modules/private-rings, P-20 "Hidden"): its only screen
// lives among the device tools, which a build for people does not have, so its native library (Rust, with the
// TLS and compression crates it brings) stays out of the APK. Development builds keep it for the spike;
// src/adapters/rings/private-rings.ts answers "unavailable" without it, and account deletion skips its step.
const { withSettingsGradle } = require('expo/config-plugins')

const MARKER = '// lunko: LUNKO_PQ flag'
const LINE = `${MARKER}
expoAutolinking.exclude = System.getenv('LUNKO_PQ')?.trim() == '1' ? [] : ['practice-vault']
`
/** Native modules a store build never links. */
const STORE_EXCLUDED = ['practice-vault', 'private-rings']
const STORE_LINES = `${MARKER}
if (System.getenv('LUNKO_PQ')?.trim() == '1') throw new GradleException('LUNKO_PQ=1 cannot go into a store build')
expoAutolinking.exclude = [${STORE_EXCLUDED.map((name) => `'${name}'`).join(', ')}]
`
/** Lines this plugin wrote before, under any marker of ours: they are replaced, never doubled. */
const WRITTEN = /\n\/\/ lunko: [^\n]*flag\n(?:if \(System\.getenv[^\n]*\n)?expoAutolinking\.exclude = [^\n]*\n/

/** Puts the exclusion right after the plugins block, before autolinking runs; for good in a store project. */
function addExclusion(contents, store = false) {
  const clean = contents.replace(WRITTEN, '')
  const plugins = /plugins\s*\{[^}]*id\("expo-autolinking-settings"\)[^}]*\}\n/
  if (!plugins.test(clean))
    throw new Error('with-pq-flag: settings.gradle has no expo-autolinking-settings plugins block')
  return clean.replace(plugins, (block) => `${block}\n${store ? STORE_LINES : LINE}`)
}

module.exports = function withPqFlag(config, { storePackage } = {}) {
  const store = Boolean(storePackage) && config.android?.package === storePackage
  return withSettingsGradle(config, (mod) => {
    mod.modResults.contents = addExclusion(mod.modResults.contents, store)
    return mod
  })
}
module.exports.addExclusion = addExclusion
