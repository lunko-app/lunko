const { describe, expect, it, jest } = require('@jest/globals')

const { addExclusion, STORE_EXCLUDED } = require('./with-pq-flag')

const SETTINGS = `pluginManagement {
  includeBuild(reactNativeGradlePlugin)
}

plugins {
  id("com.facebook.react.settings")
  id("expo-autolinking-settings")
}

extensions.configure(com.facebook.react.ReactSettingsExtension) { ex ->
  ex.autolinkLibrariesFromCommand(expoAutolinking.rnConfigCommand)
}
expoAutolinking.useExpoModules()
`
const LINE = "expoAutolinking.exclude = System.getenv('LUNKO_PQ')?.trim() == '1' ? [] : ['practice-vault']"

describe('with-pq-flag', () => {
  it('excludes the module unless LUNKO_PQ=1, before autolinking runs', () => {
    const out = addExclusion(SETTINGS)
    expect(out).toContain(LINE)
    expect(out.indexOf(LINE)).toBeGreaterThan(out.indexOf('id("expo-autolinking-settings")'))
    expect(out.indexOf(LINE)).toBeLessThan(out.indexOf('autolinkLibrariesFromCommand'))
    expect(out.indexOf(LINE)).toBeLessThan(out.indexOf('useExpoModules()'))
  })

  it('adds the line once', () => {
    expect(addExclusion(addExclusion(SETTINGS))).toBe(addExclusion(SETTINGS))
  })

  it('replaces a line it wrote before instead of adding a second one', () => {
    const older = addExclusion(SETTINGS).replace("['practice-vault']", "['older-name']")
    const out = addExclusion(older)
    expect(out).toBe(addExclusion(SETTINGS))
    expect(out.match(/expoAutolinking\.exclude/g)).toHaveLength(1)
  })

  it('stops the build when the settings file has another shape', () => {
    expect(() => addExclusion('rootProject.name = "x"\n')).toThrow('with-pq-flag')
  })

  it('excludes the module for good from a native project made for the store, and stops Gradle with the flag', () => {
    const out = addExclusion(SETTINGS, true)
    expect(out).not.toContain(LINE)
    const guard = "if (System.getenv('LUNKO_PQ')?.trim() == '1') throw new GradleException("
    expect(out).toContain(guard)
    expect(out).toContain(`expoAutolinking.exclude = [${STORE_EXCLUDED.map((name) => `'${name}'`).join(', ')}]\n`)
    expect(out.indexOf(guard)).toBeLessThan(out.indexOf('autolinkLibrariesFromCommand'))
    expect(out.match(/expoAutolinking\.exclude/g)).toHaveLength(1)
  })

  it("stops a store project's Gradle run unless its environment is a store build's", () => {
    const out = addExclusion(SETTINGS, true)
    const lines = [
      "if (System.getenv('LUNKO_ANDROID_PACKAGE')?.trim() != 'app.lunko') throw new GradleException(",
      "if (System.getenv('LUNKO_DEVICE_TOOLS')?.trim() == '1') throw new GradleException(",
      "if (System.getenv('LUNKO_LOCAL_CLEARTEXT')?.trim() == '1') throw new GradleException(",
    ]
    for (const line of lines) {
      expect(out).toContain(line)
      expect(out.indexOf(line)).toBeLessThan(out.indexOf('autolinkLibrariesFromCommand'))
      expect(out.indexOf(line)).toBeLessThan(out.indexOf('expoAutolinking.exclude'))
    }
    expect(addExclusion(SETTINGS, true, 'app.example')).toContain("?.trim() != 'app.example') throw")
    // A development project has none of these stops.
    for (const line of lines) expect(addExclusion(SETTINGS)).not.toContain(line)
  })

  it('replaces the shorter store lines of an earlier version in place', () => {
    const earlier = SETTINGS.replace(
      'plugins {\n  id("com.facebook.react.settings")\n  id("expo-autolinking-settings")\n}\n',
      'plugins {\n  id("com.facebook.react.settings")\n  id("expo-autolinking-settings")\n}\n\n' +
        '// lunko: LUNKO_PQ flag\n' +
        "if (System.getenv('LUNKO_PQ')?.trim() == '1') throw new GradleException('LUNKO_PQ=1 cannot go into a store build')\n" +
        "expoAutolinking.exclude = ['practice-vault', 'private-rings']\n",
    )
    expect(earlier).not.toBe(SETTINGS)
    expect(addExclusion(earlier, true)).toBe(addExclusion(SETTINGS, true))
    expect(addExclusion(earlier)).toBe(addExclusion(SETTINGS))
    expect(addExclusion(addExclusion(earlier, true), true).match(/GradleException/g)).toHaveLength(4)
  })

  it('keeps the private-rings wallet in a development project, for the spike', () => {
    expect(addExclusion(SETTINGS)).not.toContain('private-rings')
  })

  it('leaves the development client and the voice check out of a store project only', () => {
    const client = ['expo-dev-client', 'expo-dev-launcher', 'expo-dev-menu', 'expo-dev-menu-interface']
    const onlyItsOwn = ['expo-json-utils', 'expo-manifests', 'expo-updates-interface']
    expect(STORE_EXCLUDED).toEqual(expect.arrayContaining([...client, ...onlyItsOwn, 'expo-speech-recognition']))
    for (const name of [...client, ...onlyItsOwn, 'expo-speech-recognition']) {
      expect(addExclusion(SETTINGS, true)).toContain(`'${name}'`)
      expect(addExclusion(SETTINGS)).not.toContain(`'${name}'`)
    }
  })

  it('switches a native project between the two kinds in place, never doubling the lines', () => {
    const store = addExclusion(addExclusion(SETTINGS), true)
    expect(store).toBe(addExclusion(SETTINGS, true))
    expect(addExclusion(store)).toBe(addExclusion(SETTINGS))
  })
})

/** What the plugin writes into our settings.gradle for an application id: its step run by hand, not by a prebuild. */
function writtenFor(pkg, props) {
  let written
  jest.isolateModules(() => {
    jest.doMock('expo/config-plugins', () => ({
      withSettingsGradle: (config, step) => {
        written = step({ modResults: { contents: SETTINGS } }).modResults.contents
        return config
      },
    }))
    require('./with-pq-flag')({ android: { package: pkg } }, props)
  })
  jest.dontMock('expo/config-plugins')
  return written
}

describe('with-pq-flag in a prebuild', () => {
  it('writes the store lines for the store id only', () => {
    const props = { storePackage: 'app.lunko' }
    expect(writtenFor('app.lunko', props)).toBe(addExclusion(SETTINGS, true))
    expect(writtenFor('app.lunko.dev', props)).toBe(addExclusion(SETTINGS))
    expect(writtenFor('app.lunko.preview', props)).toBe(addExclusion(SETTINGS))
    // Listed without props, as before: the flag decides at Gradle time.
    expect(writtenFor('app.lunko', undefined)).toBe(addExclusion(SETTINGS))
  })
})
