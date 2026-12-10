const { describe, expect, it, jest } = require('@jest/globals')

const { setStoreArchitectures } = require('./with-store-abi')

const TEMPLATE = [
  { type: 'comment', value: ' Use this property to specify which architecture you want to build.' },
  { key: 'reactNativeArchitectures', type: 'property', value: 'armeabi-v7a,arm64-v8a,x86,x86_64' },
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
    require('./with-store-abi')({ android: { package: pkg } }, { storePackage: 'app.lunko' })
  })
  jest.dontMock('expo/config-plugins')
  return written
}

const architectures = (properties) =>
  properties.filter((item) => item.key === 'reactNativeArchitectures').map((item) => item.value)

describe('with-store-abi', () => {
  it('builds a store project for arm64 only, with one line', () => {
    expect(architectures(writtenFor('app.lunko'))).toEqual(['arm64-v8a'])
    expect(writtenFor('app.lunko')).toContainEqual(TEMPLATE[2])
  })

  it('leaves development projects for every architecture, the emulator included', () => {
    expect(architectures(writtenFor('app.lunko.dev'))).toEqual(['armeabi-v7a,arm64-v8a,x86,x86_64'])
  })

  it('never doubles the line', () => {
    expect(architectures(setStoreArchitectures(setStoreArchitectures(TEMPLATE)))).toEqual(['arm64-v8a'])
  })
})
