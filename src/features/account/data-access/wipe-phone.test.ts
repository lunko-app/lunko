import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { appLockNative } from '@/adapters/app-lock/app-lock'
import { setStoreEncryptionForTest } from '@/adapters/storage/phone-store'
import { clearAppCache } from '@/adapters/cache/app-cache'
import { forgetAccount } from '@/features/account/data-access/account-store'
import { dropSharedMessaging } from '@/features/messaging/data-access/shared-messaging'

import { noteAccountSaved } from './wipe-guard'
import { hasUnfinishedWipe, isWiping, onWipeGuard, resumeWipe, wipeThisPhone } from './wipe-phone'

const mockStores = new Map<string, Map<string, string>>()
const mockWipeKeys = jest.fn(async () => 3)
const mockForgetTranslatorFiles = jest.fn(async () => 1)

jest.mock('react-native-mmkv', () => ({
  createMMKV: ({ id }: { id: string }) => {
    const store = mockStores.get(id) ?? new Map<string, string>()
    mockStores.set(id, store)
    return {
      clearAll: () => store.clear(),
      getString: (key: string) => store.get(key),
      remove: (key: string) => void store.delete(key),
      set: (key: string, value: string) => void store.set(key, value),
    }
  },
}))
jest.mock('@/adapters/app-lock/app-lock', () => {
  const native = { forgetTranslatorFiles: () => mockForgetTranslatorFiles(), wipeKeys: () => mockWipeKeys() }
  return { appLockNative: () => native }
})
jest.mock('@/adapters/wallet/forget-wallet', () => ({ forgetWalletOnDevice: async () => undefined }))
jest.mock('@/adapters/translate/on-device', () => ({ onDeviceTranslation: { isInBuild: () => false } }))
jest.mock('@/adapters/messaging/xmtp', () => ({ forgetMessagingOnDevice: async () => undefined }))
jest.mock('@/adapters/cache/app-cache', () => ({ clearAppCache: jest.fn(() => undefined) }))
jest.mock('@/adapters/rings/private-rings', () => ({ privateRings: { forget: async () => undefined } }))
jest.mock('@/adapters/wallpaper/local-wallpaper', () => ({ forgetLocalWallpaper: async () => undefined }))
jest.mock('@/features/account/data-access/account-store', () => ({ forgetAccount: jest.fn(async () => undefined) }))
jest.mock('@/features/account/data-access/device-key', () => ({
  forgetDeviceKey: async () => undefined,
  loadDeviceKey: async () => ({ publicKeyHex: 'ab'.repeat(32), sign: async () => 'cd'.repeat(64) }),
}))
const mockLeave = jest.fn(async (_key: unknown) => undefined)
jest.mock('@/features/account/data-access/edge-devices', () => ({ leaveOnEdge: (key: unknown) => mockLeave(key) }))
const mockHasRecoveryKey = jest.fn(async () => false)
jest.mock('@/features/account/data-access/recovery-store', () => ({
  forgetRecovery: async () => undefined,
  hasRecoveryKey: () => mockHasRecoveryKey(),
}))
jest.mock('@/features/chats/data-access/chat-directory', () => ({ forgetChatsOnDevice: async () => undefined }))
jest.mock('@/features/chats/data-access/cleared-chats', () => ({ forgetClearedChats: async () => undefined }))
jest.mock('@/features/lock/data-access/lock-store', () => ({ forgetAppLock: () => undefined }))
jest.mock('@/features/messaging/data-access/inbox-binding', () => ({ forgetInboxLink: () => undefined }))
jest.mock('@/features/messaging/data-access/shared-messaging', () => ({
  dropSharedMessaging: jest.fn(() => undefined),
  endMessagingErase: () => undefined,
}))
jest.mock('@/features/my-lunko/data-access/features-store', () => ({ resetFeatures: () => undefined }))
jest.mock('@/features/my-lunko/data-access/layout-store', () => ({ resetLayout: () => undefined }))
jest.mock('@/features/practice-vault-gate/gate', () => ({ forgetPracticeVault: async () => undefined }))
jest.mock('@/features/saved/data-access/saved-store', () => ({ forgetSavedOnDevice: async () => undefined }))
jest.mock('@/features/spaces/data-access/spaces-directory', () => ({ forgetSpacesOnDevice: async () => undefined }))
jest.mock('@/features/wallet/util/format-error', () => ({ formatError: (error: unknown) => String(error) }))
jest.mock('@/ui/look', () => ({ resetLook: () => undefined }))

const hooks = () => ({ forgetLoaded: jest.fn(), forgetWallet: jest.fn(async () => undefined) })
const cache = jest.mocked(clearAppCache)
const profile = jest.mocked(forgetAccount)
const messaging = jest.mocked(dropSharedMessaging)

describe('wiping this phone', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockStores.clear()
    setStoreEncryptionForTest(false)
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  it('removes the keys first, then stops messaging and returns to the welcome screen', async () => {
    await expect(wipeThisPhone(hooks())).resolves.toEqual({ wiped: true })
    const keys = mockWipeKeys.mock.invocationCallOrder[0]
    expect(keys).toBeLessThan(messaging.mock.invocationCallOrder[0])
    expect(keys).toBeLessThan(profile.mock.invocationCallOrder[0])
    expect(profile.mock.invocationCallOrder[0]).toBeLessThan(cache.mock.invocationCallOrder[0])
    expect(mockForgetTranslatorFiles).toHaveBeenCalledTimes(1)
  })

  it('with a recovery key and the account staying, tells Edge the phone left before the keys go', async () => {
    mockHasRecoveryKey.mockResolvedValue(true)
    await expect(wipeThisPhone(hooks(), { leave: true })).resolves.toEqual({ wiped: true })
    expect(mockLeave).toHaveBeenCalledTimes(1)
    expect(mockLeave.mock.invocationCallOrder[0]).toBeLessThan(mockWipeKeys.mock.invocationCallOrder[0] ?? 0)
    // An account deletion (Edge already said yes) and an account without a recovery key send nothing.
    mockLeave.mockClear()
    await wipeThisPhone(hooks())
    mockHasRecoveryKey.mockResolvedValue(false)
    await wipeThisPhone(hooks(), { leave: true })
    expect(mockLeave).not.toHaveBeenCalled()
  })

  it('wipes even when Edge cannot hear the phone leave', async () => {
    mockHasRecoveryKey.mockResolvedValue(true)
    mockLeave.mockRejectedValueOnce(new Error('offline'))
    await expect(wipeThisPhone(hooks(), { leave: true })).resolves.toEqual({ wiped: true })
    mockHasRecoveryKey.mockResolvedValue(false)
  })

  it('raises the guard for the whole wipe and lifts it at the end', async () => {
    const seen: boolean[] = []
    const stop = onWipeGuard((wiping) => seen.push(wiping))
    await wipeThisPhone(hooks())
    stop()
    expect(seen).toEqual([true, false])
    expect(isWiping()).toBe(false)
  })

  it('wipes the open stores, keeps no mark when every step went through', async () => {
    mockStores.set('lunko-pay', new Map([['queued', '{}']]))
    await wipeThisPhone(hooks())
    expect(mockStores.get('lunko-pay')?.size).toBe(0)
    expect(hasUnfinishedWipe()).toBe(false)
  })

  it('keeps a mark of a step that failed twice, and the next start finishes it while the account is still new', async () => {
    cache.mockImplementation(() => {
      throw new Error('busy')
    })
    await expect(wipeThisPhone(hooks())).resolves.toEqual({ wiped: false })
    expect(hasUnfinishedWipe()).toBe(true)
    cache.mockReset()
    mockWipeKeys.mockClear()
    await resumeWipe(hooks())
    expect(cache).toHaveBeenCalledTimes(1)
    expect(mockWipeKeys).not.toHaveBeenCalled()
    expect(hasUnfinishedWipe()).toBe(false)
  })

  it('never touches an account made after the wipe: the mark is dropped instead', async () => {
    cache.mockImplementation(() => {
      throw new Error('busy')
    })
    await wipeThisPhone(hooks())
    cache.mockReset()
    noteAccountSaved()
    await resumeWipe(hooks())
    expect(cache).not.toHaveBeenCalled()
    expect(hasUnfinishedWipe()).toBe(false)
  })

  it('has nothing to resume on a phone that never wiped', async () => {
    await resumeWipe(hooks())
    expect(mockWipeKeys).not.toHaveBeenCalled()
    expect(appLockNative().wipeKeys).toBeDefined()
  })
})
