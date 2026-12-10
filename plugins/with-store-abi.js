// A native project made for the store's application id builds for arm64 phones only: the Seeker and the
// Android phones LUNKO goes to next are arm64, and a second architecture would double the APK. The x86_64
// emulator runs development builds. Gradle's -PreactNativeArchitectures still wins on the command line, so
// the store build passes none.
const { withGradleProperties } = require('expo/config-plugins')

const KEY = 'reactNativeArchitectures'
const STORE_ARCHITECTURES = 'arm64-v8a'

/** Sets the architectures of a store project in gradle.properties, once, in place of the template's line. */
function setStoreArchitectures(properties) {
  const rest = properties.filter((item) => !(item.type === 'property' && item.key === KEY))
  return [...rest, { type: 'property', key: KEY, value: STORE_ARCHITECTURES }]
}

module.exports = function withStoreAbi(config, { storePackage } = {}) {
  if (!storePackage || config.android?.package !== storePackage) return config
  return withGradleProperties(config, (mod) => {
    mod.modResults = setStoreArchitectures(mod.modResults)
    return mod
  })
}
module.exports.setStoreArchitectures = setStoreArchitectures
