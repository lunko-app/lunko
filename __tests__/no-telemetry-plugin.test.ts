import { describe, expect, it, jest } from '@jest/globals'

import appConfig from '../app.config'

type ManifestNode = { $: Record<string, string>; 'meta-data'?: ManifestNode[] }
type AndroidManifest = {
  manifest: { $: Record<string, string>; application: (ManifestNode & { service?: ManifestNode[] })[] }
}

const { removeTelemetryBackend } = jest.requireActual<{
  removeTelemetryBackend: (manifest: AndroidManifest) => AndroidManifest
}>('../plugins/with-no-telemetry.js')

const DISCOVERY_SERVICE = 'com.google.android.datatransport.runtime.backends.TransportBackendDiscovery'
const CCT_BACKEND = 'backend:com.google.android.datatransport.cct.CctBackendFactory'

function baseManifest(): AndroidManifest {
  return {
    manifest: {
      $: { 'xmlns:android': 'http://schemas.android.com/apk/res/android' },
      application: [{ $: { 'android:name': '.MainApplication' } }],
    },
  }
}

describe('Google ML Kit usage metrics', () => {
  it('is switched off in every build', () => {
    expect(appConfig({ config: { name: 'base', slug: 'base' } } as never).plugins).toContain(
      './plugins/with-no-telemetry.js',
    )
  })

  it('removes the upload backend from the merged manifest, once', () => {
    const manifest = removeTelemetryBackend(removeTelemetryBackend(baseManifest()))
    const services = manifest.manifest.application[0].service ?? []

    expect(manifest.manifest.$['xmlns:tools']).toBe('http://schemas.android.com/tools')
    expect(services.filter((service) => service.$['android:name'] === DISCOVERY_SERVICE)).toEqual([
      {
        $: { 'android:exported': 'false', 'android:name': DISCOVERY_SERVICE },
        'meta-data': [{ $: { 'android:name': CCT_BACKEND, 'tools:node': 'remove' } }],
      },
    ])
  })
})
