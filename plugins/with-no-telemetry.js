// Keeps Google ML Kit from sending usage metrics to Google. ML Kit queues an event for every
// translation and model download (the app id, an installation id, country, mobile carrier, device
// model, network type) and uploads the queue through the datatransport "cct" backend. No
// third-party analytics may run in the app, so the backend's registration is removed from the
// merged manifest. The library classes stay, so nothing crashes: with no backend registered, new
// events are rejected and any queued ones are deleted on the phone instead of being sent.
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins')

const DISCOVERY_SERVICE = 'com.google.android.datatransport.runtime.backends.TransportBackendDiscovery'
const CCT_BACKEND = 'backend:com.google.android.datatransport.cct.CctBackendFactory'

function removeTelemetryBackend(androidManifest) {
  const manifest = androidManifest.manifest
  manifest.$['xmlns:tools'] = manifest.$['xmlns:tools'] ?? 'http://schemas.android.com/tools'
  const application = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest)
  const services = (application.service ?? []).filter((service) => service.$['android:name'] !== DISCOVERY_SERVICE)
  services.push({
    $: { 'android:exported': 'false', 'android:name': DISCOVERY_SERVICE },
    'meta-data': [{ $: { 'android:name': CCT_BACKEND, 'tools:node': 'remove' } }],
  })
  application.service = services
  return androidManifest
}

module.exports = function withNoTelemetry(config) {
  return withAndroidManifest(config, (mod) => {
    mod.modResults = removeTelemetryBackend(mod.modResults)
    return mod
  })
}
module.exports.removeTelemetryBackend = removeTelemetryBackend
