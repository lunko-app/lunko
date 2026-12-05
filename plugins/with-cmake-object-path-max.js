// Windows builds: the NDK's ninja cannot stat paths longer than 260 characters, and some
// generated native sources (react-native-gesture-handler codegen) produce object file
// paths beyond that. CMake shortens long object names with a hash only when
// CMAKE_OBJECT_PATH_MAX is set, and its Android platform files leave it unset.
// Setting it for the app's native build keeps every object path under the limit.
// Harmless on Linux and macOS.
const { withAppBuildGradle } = require('expo/config-plugins')

const MARKER = '// lunko: cmake object path max'
const SNIPPET = `
${MARKER}
android {
    defaultConfig {
        externalNativeBuild {
            cmake {
                arguments "-DCMAKE_OBJECT_PATH_MAX=250"
            }
        }
    }
}
`

module.exports = function withCmakeObjectPathMax(config) {
  return withAppBuildGradle(config, (mod) => {
    if (!mod.modResults.contents.includes(MARKER)) {
      mod.modResults.contents += SNIPPET
    }
    return mod
  })
}
