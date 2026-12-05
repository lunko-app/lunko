// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config')
const expoConfig = require('eslint-config-expo/flat')

// Screens never import an engine directly: they use the adapters in src/adapters, so the
// messaging protocol or the translator can change without touching them.
const messagingSdk = { group: ['@xmtp/*'], message: 'Use the messaging session from src/adapters/messaging.' }
const translator = {
  group: ['**/modules/translate-native', '**/modules/translate-native/**'],
  message: 'Use the translator from src/adapters/translate.',
}

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'android/*', 'ios/*', 'server/*'],
  },
  {
    ignores: ['src/adapters/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: [messagingSdk, translator] }] },
  },
  {
    files: ['src/adapters/messaging/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: [translator] }] },
  },
  {
    files: ['src/adapters/translate/**'],
    rules: { 'no-restricted-imports': ['error', { patterns: [messagingSdk] }] },
  },
])
