// The camera reads QR codes in the app's own window (MOBILE_ARCHITECTURE «Камера, QR»). expo-camera
// also brings Google's document scanner from Play services unless told otherwise; LUNKO never uses
// it, so it stays out of the APK.
const { withGradleProperties } = require('expo/config-plugins')

const KEY = 'expo.camera.document-scanner-enabled'

module.exports = function withCameraQrOnly(config) {
  return withGradleProperties(config, (mod) => {
    const existing = mod.modResults.find((item) => item.type === 'property' && item.key === KEY)
    if (existing) existing.value = 'false'
    else mod.modResults.push({ key: KEY, type: 'property', value: 'false' })
    return mod
  })
}
