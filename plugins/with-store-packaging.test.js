const { describe, expect, it, jest } = require('@jest/globals')

const { setCompressedLibraries } = require('./with-store-packaging')

const TEMPLATE = [
  { type: 'comment', value: ' Use legacy packaging to compress native libraries in the resulting APK.' },
  { key: 'expo.useLegacyPackaging', type: 'property', value: 'false' },
  { key: 'newArchEnabled', type: 'property', value: 'true' },
]

/** What the plugin leaves in gradle.properties for an application id: its step run by hand, not by a prebuild. */
function writtenFor(pkg) {
  let written = TEMPLATE
  jest.isolateModules(() => {
    jest.doMock('expo/config-plugins', () => ({
      withGradleProperties: (config, step) => {
        written = step({ modResults: TEMPLATE }).modResults
        return config
      },
    }))
    require('./with-store-packaging')({ android: { package: pkg } }, { storePackage: 'app.lunko' })
  })
  jest.dontMock('expo/config-plugins')
  return written
}

const packaging = (properties) =>
  properties.filter((item) => item.key === 'expo.useLegacyPackaging').map((item) => item.value)

describe('with-store-packaging', () => {
  it('compresses the native libraries of a store project, with one line', () => {
    expect(packaging(writtenFor('app.lunko'))).toEqual(['true'])
    expect(writtenFor('app.lunko')).toContainEqual(TEMPLATE[2])
  })

  it('leaves development projects with the default', () => {
    expect(packaging(writtenFor('app.lunko.dev'))).toEqual(['false'])
  })

  it('never doubles the line', () => {
    expect(packaging(setCompressedLibraries(setCompressedLibraries(TEMPLATE)))).toEqual(['true'])
  })
})
