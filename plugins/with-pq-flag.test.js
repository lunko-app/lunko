const { describe, expect, it } = require('@jest/globals')

const { addExclusion } = require('./with-pq-flag')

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
})
