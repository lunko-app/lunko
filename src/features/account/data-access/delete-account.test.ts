import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { clearAppCache } from '@/adapters/cache/app-cache'
import { forgetDeviceKey } from '@/features/account/data-access/device-key'
import { deleteAccountOnEdge } from '@/features/account/data-access/edge-account'
import { forgetChatsOnDevice } from '@/features/chats/data-access/chat-directory'
import { forgetClearedChats } from '@/features/chats/data-access/cleared-chats'
import { eraseSharedMessaging } from '@/features/messaging/data-access/shared-messaging'
import { forgetPracticeVault } from '@/features/practice-vault-gate/gate'

import { deleteAccount } from './delete-account'

jest.mock('@/adapters/app-lock/app-lock', () => ({
  appLockNative: () => ({ forgetTranslatorFiles: async () => 0, wipeKeys: async () => 0 }),
}))
jest.mock('@/adapters/wallet/forget-wallet', () => ({ forgetWalletOnDevice: async () => undefined }))
jest.mock('@/adapters/translate/on-device', () => ({ onDeviceTranslation: { isInBuild: () => false } }))
jest.mock('@/adapters/messaging/xmtp', () => ({ forgetMessagingOnDevice: async () => undefined }))
jest.mock('@/features/lock/data-access/lock-store', () => ({ forgetAppLock: () => undefined }))
jest.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    clearAll: () => undefined,
    getString: () => undefined,
    remove: () => undefined,
    set: () => undefined,
  }),
}))
jest.mock('@/adapters/cache/app-cache', () => ({ clearAppCache: jest.fn(() => undefined) }))
jest.mock('@/adapters/rings/private-rings', () => ({ privateRings: { forget: async () => undefined } }))
jest.mock('@/features/account/data-access/account-store', () => ({ forgetAccount: () => undefined }))
jest.mock('@/features/account/data-access/device-key', () => ({ forgetDeviceKey: jest.fn(async () => undefined) }))
jest.mock('@/features/account/data-access/edge-account', () => ({
  deleteAccountOnEdge: jest.fn(async () => undefined),
}))
jest.mock('@/features/chats/data-access/chat-directory', () => ({
  forgetChatsOnDevice: jest.fn(async () => undefined),
}))
jest.mock('@/features/chats/data-access/cleared-chats', () => ({
  forgetClearedChats: jest.fn(async (_peers: readonly string[]) => undefined),
}))
jest.mock('@/features/messaging/data-access/inbox-binding', () => ({ forgetInboxLink: () => undefined }))
jest.mock('@/features/messaging/data-access/shared-messaging', () => ({
  dropSharedMessaging: () => undefined,
  endMessagingErase: () => undefined,
  eraseSharedMessaging: jest.fn(async (peers: string[] = []) => peers),
  openSharedMessaging: async () => undefined,
}))
// The door of the optional module: in a build with it, this step wipes the module's key (modules/practice-vault).
jest.mock('@/features/practice-vault-gate/gate', () => ({ forgetPracticeVault: jest.fn(async () => undefined) }))
jest.mock('@/features/wallet/util/format-error', () => ({ formatError: (error: unknown) => String(error) }))

const edge = jest.mocked(deleteAccountOnEdge)
const moduleKey = jest.mocked(forgetPracticeVault)
const deviceKey = jest.mocked(forgetDeviceKey)
const cache = jest.mocked(clearAppCache)
const contacts = jest.mocked(forgetChatsOnDevice)
const clearedChats = jest.mocked(forgetClearedChats)
const erase = jest.mocked(eraseSharedMessaging)
const hooks = () => ({ forgetLoaded: jest.fn(), forgetWallet: jest.fn(async () => undefined) })

describe('account deletion and the optional module key', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  it('wipes the module key once Lunko Edge has deleted the account', async () => {
    await expect(deleteAccount('olena', hooks())).resolves.toEqual({ wiped: true })
    expect(moduleKey).toHaveBeenCalledTimes(1)
    expect(edge.mock.invocationCallOrder[0]).toBeLessThan(moduleKey.mock.invocationCallOrder[0])
  })

  it('keeps everything on the phone, the key and the cache included, when Edge says no', async () => {
    edge.mockRejectedValueOnce(new Error('offline'))
    await expect(deleteAccount('olena', hooks())).rejects.toThrow('offline')
    expect(moduleKey).not.toHaveBeenCalled()
    expect(cache).not.toHaveBeenCalled()
  })

  it('forgets the marks of cleared chats before the contacts they are found through', async () => {
    await expect(deleteAccount('olena', hooks())).resolves.toEqual({ wiped: true })
    expect(clearedChats).toHaveBeenCalled()
    expect(clearedChats.mock.invocationCallOrder[0]).toBeLessThan(contacts.mock.invocationCallOrder[0])
  })

  it('still forgets the marks of the chats the session named when the erase fails', async () => {
    erase.mockImplementationOnce(async (peers: string[] = []) => {
      peers.push('peer-a')
      throw new Error('erase failed')
    })
    await expect(deleteAccount('olena', hooks())).resolves.toEqual({ wiped: false })
    expect(clearedChats).toHaveBeenCalledWith(['peer-a'])
  })

  it('empties the cache folder, copies of picked photos included, once Edge has deleted the account', async () => {
    await expect(deleteAccount('olena', hooks())).resolves.toEqual({ wiped: true })
    expect(cache).toHaveBeenCalledTimes(1)
    expect(edge.mock.invocationCallOrder[0]).toBeLessThan(cache.mock.invocationCallOrder[0])
  })

  it('reports a cache that could not be emptied and still wipes the rest', async () => {
    cache.mockImplementation(() => {
      throw new Error('2 cache entries could not be deleted')
    })
    await expect(deleteAccount('olena', hooks())).resolves.toEqual({ wiped: false })
    expect(deviceKey).toHaveBeenCalled()
    cache.mockReset()
  })

  it('reports a key that could not be wiped and still wipes the rest', async () => {
    moduleKey.mockRejectedValue(new Error('keystore busy'))
    await expect(deleteAccount('olena', hooks())).resolves.toEqual({ wiped: false })
    expect(deviceKey).toHaveBeenCalled()
    moduleKey.mockReset()
  })

  it('tries a step that failed once more right away, so a passing hiccup does not leave the phone half wiped', async () => {
    cache.mockImplementationOnce(() => {
      throw new Error('busy for a moment')
    })
    await expect(deleteAccount('olena', hooks())).resolves.toEqual({ wiped: true })
    expect(cache).toHaveBeenCalledTimes(2)
  })
})
