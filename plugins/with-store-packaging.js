// A store project packs its native libraries compressed. The dApp Store hands people the APK itself, and
// stored uncompressed, as Android builds keep them by default to load them straight from the APK, they
// made 91 of its 112 MB. Compressed, the download is about half; the phone unpacks them once, at install,
// and loads them from there as before. Development projects keep the default.
const { withGradleProperties } = require('expo/config-plugins')

const KEY = 'expo.useLegacyPackaging'

/** gradle.properties of a store project: native libraries compressed, with one line. */
function setCompressedLibraries(properties) {
  const rest = properties.filter((item) => !(item.type === 'property' && item.key === KEY))
  return [...rest, { key: KEY, type: 'property', value: 'true' }]
}

module.exports = function withStorePackaging(config, { storePackage } = {}) {
  if (!storePackage || config.android?.package !== storePackage) return config
  return withGradleProperties(config, (mod) => {
    mod.modResults = setCompressedLibraries(mod.modResults)
    return mod
  })
}
module.exports.setCompressedLibraries = setCompressedLibraries
