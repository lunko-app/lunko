const { describe, expect, it, jest } = require('@jest/globals')

const { resetBundleCache, unsignRelease } = require('./with-store-release')

// The parts of the React Native template's app/build.gradle that the plugin reads.
const TEMPLATE = `apply plugin: "com.facebook.react"

react {
    hermesCommand = new File(["node", "--print", "require.resolve('hermes-compiler/package.json', { paths: [require.resolve('react-native/package.json')] })"].execute(null, rootDir).text.trim()).getParentFile().getAbsolutePath() + "/hermesc/%OS-BIN%/hermesc"
    bundleCommand = "export:embed"
}

android {
    signingConfigs {
        debug {
            storeFile file('debug.keystore')
        }
    }
    buildTypes {
        debug {
            signingConfig signingConfigs.debug
        }
        release {
            // Caution! In production, you need to generate your own keystore file.
            signingConfig signingConfigs.debug
            minifyEnabled enableMinifyInReleaseBuilds
        }
    }
}
`

/** What the plugin leaves in app/build.gradle for an application id: its step run by hand, not by a prebuild. */
function writtenFor(pkg) {
  let written = TEMPLATE
  jest.isolateModules(() => {
    jest.doMock('expo/config-plugins', () => ({
      withAppBuildGradle: (config, step) => {
        written = step({ modResults: { contents: TEMPLATE } }).modResults.contents
        return config
      },
    }))
    require('./with-store-release')({ android: { package: pkg } }, { storePackage: 'app.lunko' })
  })
  jest.dontMock('expo/config-plugins')
  return written
}

const signingLines = (contents) => contents.match(/signingConfig signingConfigs\.debug/g) ?? []

describe('with-store-release', () => {
  it('leaves the store release build unsigned and keeps the debug build signed', () => {
    const written = writtenFor('app.lunko')
    expect(signingLines(written)).toHaveLength(1)
    expect(written).toMatch(/debug \{\n {12}signingConfig signingConfigs\.debug\n/)
    expect(written).toMatch(/release \{[^}]*\/\/ Store build: unsigned here[^}]*minifyEnabled/)
  })

  it('makes the store bundle without Metro cache, with one line inside the react block', () => {
    const written = writtenFor('app.lunko')
    expect(written).toMatch(/react \{\n {4}extraPackagerArgs = \["--reset-cache"\]\n/)
    expect(resetBundleCache(resetBundleCache(TEMPLATE)).match(/--reset-cache/g)).toHaveLength(1)
  })

  it('leaves development projects as the template makes them', () => {
    expect(writtenFor('app.lunko.dev')).toBe(TEMPLATE)
  })

  it('changes nothing the second time', () => {
    expect(unsignRelease(unsignRelease(TEMPLATE))).toBe(unsignRelease(TEMPLATE))
  })

  it('stops a build whose project has no release build type or no react block', () => {
    expect(() => unsignRelease(TEMPLATE.replace('release {', 'staging {'))).toThrow(/no release build type/)
    expect(() => resetBundleCache(TEMPLATE.replace('react {', 'reactive = {'))).toThrow(/no react block/)
  })
})
