import { describe, expect, it, jest } from '@jest/globals'

// Account deletion with the real private-rings adapter: a store build links no rings module (plugins/with-pq-flag.js)
// and the deletion still goes through every step; a development build with the module closes the practice account.

jest.mock('@/adapters/app-lock/app-lock', () => ({
  appLockNative: () => ({ forgetTranslatorFiles: async () => 0, wipeKeys: async () => 0 }),
}))
jest.mock('@/adapters/wallet/forget-wallet', () => ({ forgetWalletOnDevice: async () => undefined }))
jest.mock('@/adapters/translate/on-device', () => ({ onDeviceTranslation: { isInBuild: () => false } }))
jest.mock('@/adapters/messaging/xmtp', () => ({ forgetMessagingOnDevice: async () => undefined }))
jest.mock('@/features/lock/data-access/lock-store', () => ({ forgetAppLock: () => undefined }))
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: async () => undefined,
  getItemAsync: async () => null,
  setItemAsync: async () => undefined,
}))
jest.mock('@/core/config', () => ({ EDGE_URL: 'https://edge.test' }))
jest.mock('@/adapters/cache/app-cache', () => ({ clearAppCache: () => undefined }))
jest.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    clearAll: () => undefined,
    getString: () => undefined,
    remove: () => undefined,
    set: () => undefined,
  }),
}))
jest.mock('@/features/account/data-access/account-store', () => ({ forgetAccount: () => undefined }))
jest.mock('@/features/account/data-access/device-key', () => ({ forgetDeviceKey: async () => undefined }))
jest.mock('@/features/account/data-access/edge-account', () => ({ deleteAccountOnEdge: async () => undefined }))
jest.mock('@/features/chats/data-access/chat-directory', () => ({ forgetChatsOnDevice: () => undefined }))
jest.mock('@/features/chats/data-access/cleared-chats', () => ({ forgetClearedChats: () => undefined }))
jest.mock('@/features/messaging/data-access/inbox-binding', () => ({ forgetInboxLink: () => undefined }))
jest.mock('@/features/messaging/data-access/shared-messaging', () => ({
  dropSharedMessaging: () => undefined,
  endMessagingErase: () => undefined,
  eraseSharedMessaging: async () => [],
  openSharedMessaging: async () => undefined,
}))
jest.mock('@/features/practice-vault-gate/gate', () => ({ forgetPracticeVault: async () => undefined }))
jest.mock('@/features/wallet/util/format-error', () => ({ formatError: (error: unknown) => String(error) }))

type Native = { isAvailable: () => boolean; keyDirectory: () => string; call: (request: string) => Promise<string> }
type Deletion = typeof import('./delete-account')

/** Account deletion as a build loads it: with the rings module, or without it (null). */
function deletionWith(native: Native | null): Deletion {
  let deletion: Deletion | undefined
  jest.isolateModules(() => {
    jest.doMock('expo', () => ({ requireOptionalNativeModule: () => native }))
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    deletion = require('./delete-account') as Deletion
  })
  jest.dontMock('expo')
  return deletion as Deletion
}

const hooks = () => ({ forgetLoaded: jest.fn(), forgetWallet: jest.fn(async () => undefined) })

describe('account deletion and the private-rings module', () => {
  it('goes through every step in a build without the module (a store build)', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined)
    await expect(deletionWith(null).deleteAccount('olena', hooks())).resolves.toEqual({ wiped: true })
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('closes the practice account in a build with the module', async () => {
    const call = jest.fn(async (_request: string) => JSON.stringify({ closed: true, ms: 1, ok: true }))
    const native = { call, isAvailable: () => true, keyDirectory: () => '/keys' }
    await expect(deletionWith(native).deleteAccount('olena', hooks())).resolves.toEqual({ wiped: true })
    expect(call.mock.calls.map(([request]) => JSON.parse(request).cmd)).toEqual(['close'])
  })
})
