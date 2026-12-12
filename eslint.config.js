// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require('eslint/config')
const expoConfig = require('eslint-config-expo/flat')

// Screens and features never import an engine or native module directly: they talk only to
// src/adapters/*, so wallet providers, messaging protocols, native rings, invites and translators
// can evolve without touching screens (DECISIONS A-02, A-06, W-08).
const messagingSdk = {
  group: ['@xmtp/*'],
  message: 'Use the messaging port from src/adapters/messaging.',
}
const walletSdk = {
  group: ['@wallet-ui/*', '@solana-mobile/*'],
  message: 'Use the wallet & signing port from src/adapters/wallet.',
}
const legacyWeb3 = {
  group: ['@solana/web3.js', '@solana/web3.js/*'],
  message: 'Use @solana/kit; @solana/web3.js is allowed only inside modules/ledger-signer.',
}
const translator = {
  group: ['**/modules/translate-native', '**/modules/translate-native/**', '**/modules/translate-native*'],
  message: 'Use the translator from src/adapters/translate.',
}
const privateRings = {
  group: ['**/modules/private-rings', '**/modules/private-rings/**', '**/modules/private-rings*'],
  message: 'Use the private rings adapter from src/adapters/rings.',
}
const inviteNative = {
  group: ['**/modules/invite-native', '**/modules/invite-native/**', '**/modules/invite-native*'],
  message: 'Use the invite adapter from src/adapters/invite.',
}
const screenShieldNative = {
  group: ['**/modules/screen-shield', '**/modules/screen-shield/**', '**/modules/screen-shield*'],
  message: 'Use the screen-shield adapter from src/adapters/screen-shield.',
}

module.exports = defineConfig([
  expoConfig,
  {
    ignores: ['dist/*', 'android/*', 'ios/*', 'server/*'],
  },
  {
    ignores: ['src/adapters/**', 'modules/ledger-signer/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [messagingSdk, walletSdk, legacyWeb3, translator, privateRings, inviteNative, screenShieldNative],
        },
      ],
    },
  },
  {
    files: ['modules/ledger-signer/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [messagingSdk, walletSdk, translator, privateRings, inviteNative] },
      ],
    },
  },
  {
    files: ['src/adapters/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [legacyWeb3] }],
    },
  },
  {
    files: ['src/adapters/messaging/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [legacyWeb3, walletSdk, translator, privateRings, inviteNative] }],
    },
  },
  {
    files: ['src/adapters/translate/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [legacyWeb3, messagingSdk, walletSdk, privateRings, inviteNative] },
      ],
    },
  },
  {
    files: ['src/adapters/wallet/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [legacyWeb3, messagingSdk, translator, privateRings, inviteNative] },
      ],
    },
  },
  {
    files: ['src/adapters/rings/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [legacyWeb3, messagingSdk, walletSdk, translator, inviteNative] }],
    },
  },
  {
    files: ['src/adapters/invite/**'],
    rules: {
      'no-restricted-imports': ['error', { patterns: [legacyWeb3, messagingSdk, walletSdk, translator, privateRings] }],
    },
  },
  {
    files: ['src/adapters/vault/**', 'src/adapters/calls/**', 'src/adapters/assistant/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: [legacyWeb3, messagingSdk, walletSdk, translator, privateRings, inviteNative] },
      ],
    },
  },
])
