// Windows only, preloaded with NODE_OPTIONS=--require <this file> for `expo prebuild` (scripts/build-store-apk.sh).
// @expo/config-plugins hands tinyglobby absolute Windows patterns written with backslashes (Package.js:
// path.join(projectRoot, 'android/app/src/<type>/java/**/*.@(java|kt)')). tinyglobby reads a backslash as an
// escape, so the pattern's base becomes the drive root and the package refactor walks the whole drive. Here
// such patterns get forward slashes, which tinyglobby expects. Nothing else changes: relative patterns and
// options pass through untouched, and the native project comes out the same as on any other machine.
const Module = require('node:module')
const path = require('node:path')

const fix = (pattern) =>
  typeof pattern === 'string' && path.win32.isAbsolute(pattern) && pattern.includes('\\')
    ? pattern.replace(/\\/g, '/')
    : pattern
const fixAll = (patterns) => (Array.isArray(patterns) ? patterns.map(fix) : fix(patterns))

const load = Module._load
Module._load = function lunkoGlobShim(request, parent, isMain) {
  const exported = load.call(this, request, parent, isMain)
  if (request !== 'tinyglobby' || !exported || exported.lunkoGlobShim) return exported
  return {
    ...exported,
    glob: (patterns, options) => exported.glob(fixAll(patterns), options),
    globSync: (patterns, options) => exported.globSync(fixAll(patterns), options),
    lunkoGlobShim: true,
  }
}
