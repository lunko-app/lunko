// Lets a release build talk plain HTTP to this phone's own loopback address only, so a test
// build can reach Lunko Edge and the messaging server on a computer through `adb reverse`
// (the traffic goes over the USB cable). Every other host stays https-only.
// Added only when the build sets LUNKO_LOCAL_CLEARTEXT=1; a build for other people must use an
// https Edge instead and leave this out.
const fs = require('fs')
const path = require('path')
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require('expo/config-plugins')

const CONFIG_NAME = 'lunko_local_cleartext'

const networkSecurityXml = `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by plugins/with-local-cleartext.js: plain HTTP to the phone's loopback address only. -->
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">localhost</domain>
    <domain includeSubdomains="false">127.0.0.1</domain>
  </domain-config>
</network-security-config>
`

module.exports = function withLocalCleartext(config) {
  config = withAndroidManifest(config, (mod) => {
    const application = AndroidConfig.Manifest.getMainApplicationOrThrow(mod.modResults)
    application.$['android:networkSecurityConfig'] = `@xml/${CONFIG_NAME}`
    return mod
  })
  return withDangerousMod(config, [
    'android',
    (mod) => {
      const directory = path.join(mod.modRequest.platformProjectRoot, 'app', 'src', 'main', 'res', 'xml')
      fs.mkdirSync(directory, { recursive: true })
      fs.writeFileSync(path.join(directory, `${CONFIG_NAME}.xml`), networkSecurityXml)
      return mod
    },
  ])
}
