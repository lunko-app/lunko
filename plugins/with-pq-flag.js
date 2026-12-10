// The native signer of the optional module in modules/practice-vault is linked only into a build with
// LUNKO_PQ=1: without the flag the build excludes the module from Expo autolinking, so the APK carries
// neither its code nor its signing library. Gradle reads the flag when it runs, as Metro does for the bundle
// (metro.config.js), so one environment variable decides both halves of a build.
const { withSettingsGradle } = require('expo/config-plugins')

const MARKER = '// lunko: LUNKO_PQ flag'
const LINE = `${MARKER}
expoAutolinking.exclude = System.getenv('LUNKO_PQ')?.trim() == '1' ? [] : ['practice-vault']
`
/** A line this plugin wrote before, under any marker of ours: it is replaced, never doubled. */
const WRITTEN = /\n\/\/ lunko: [^\n]*flag\nexpoAutolinking\.exclude = [^\n]*\n/

/** Puts the exclusion right after the plugins block, before autolinking runs. */
function addExclusion(contents) {
  const clean = contents.replace(WRITTEN, '')
  const plugins = /plugins\s*\{[^}]*id\("expo-autolinking-settings"\)[^}]*\}\n/
  if (!plugins.test(clean))
    throw new Error('with-pq-flag: settings.gradle has no expo-autolinking-settings plugins block')
  return clean.replace(plugins, (block) => `${block}\n${LINE}`)
}

module.exports = function withPqFlag(config) {
  return withSettingsGradle(config, (mod) => {
    mod.modResults.contents = addExclusion(mod.modResults.contents)
    return mod
  })
}
module.exports.addExclusion = addExclusion
