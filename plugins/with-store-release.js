// The store project's release build comes out of Gradle unsigned, with its JavaScript bundle made afresh.
//
// The React Native template signs the release build with the debug keystore (android/app/debug.keystore). A
// store APK signed that way installs, but no update from the store could ever replace it: the publisher signs
// the store APK afterwards, with the store's key only. And the bundle that ships never reuses Metro's transform
// cache from earlier builds on the same machine. Projects with other application ids keep the template, so
// their release builds install on a test phone as they come.
const { withAppBuildGradle } = require('expo/config-plugins')

const DEBUG_SIGNING = /^([ \t]*)signingConfig\s+signingConfigs\.debug[ \t]*$/m
const UNSIGNED = '// Store build: unsigned here, signed afterwards with the store key only.'
const RESET_CACHE = 'extraPackagerArgs = ["--reset-cache"]'

/** Where the inside of the first `<name> {` block after `from` starts and ends, or null. */
function blockBody(contents, name, from = 0) {
  const match = new RegExp(`\\b${name}\\s*\\{`).exec(contents.slice(from))
  if (!match) return null
  const start = from + match.index + match[0].length
  let depth = 1
  for (let at = start; at < contents.length; at += 1) {
    if (contents[at] === '{') depth += 1
    if (contents[at] === '}') depth -= 1
    if (depth === 0) return { end: at, start }
  }
  return null
}

/** app/build.gradle with the release build type left unsigned; the debug build type keeps its key. */
function unsignRelease(contents) {
  const types = blockBody(contents, 'buildTypes')
  const release = types && blockBody(contents, 'release', types.start)
  if (!release || release.end > types.end) {
    throw new Error('with-store-release: app/build.gradle has no release build type')
  }
  const body = contents.slice(release.start, release.end).replace(DEBUG_SIGNING, `$1${UNSIGNED}`)
  return contents.slice(0, release.start) + body + contents.slice(release.end)
}

/** app/build.gradle with the bundle made without Metro's cache, with one line. */
function resetBundleCache(contents) {
  if (contents.includes(RESET_CACHE)) return contents
  const react = blockBody(contents, 'react')
  if (!react) throw new Error('with-store-release: app/build.gradle has no react block')
  return `${contents.slice(0, react.start)}\n    ${RESET_CACHE}${contents.slice(react.start)}`
}

module.exports = function withStoreRelease(config, { storePackage } = {}) {
  if (!storePackage || config.android?.package !== storePackage) return config
  return withAppBuildGradle(config, (mod) => {
    mod.modResults.contents = resetBundleCache(unsignRelease(mod.modResults.contents))
    return mod
  })
}
module.exports.resetBundleCache = resetBundleCache
module.exports.unsignRelease = unsignRelease
