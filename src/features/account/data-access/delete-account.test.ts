import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { forgetDeviceKey } from '@/features/account/data-access/device-key'
import { deleteAccountOnEdge } from '@/features/account/data-access/edge-account'
import { forgetPracticeVault } from '@/features/practice-vault-gate/gate'

import { deleteAccount } from './delete-account'

jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({ clearAll: () => undefined }) }))
jest.mock('@/adapters/rings/private-rings', () => ({ privateRings: { forget: async () => undefined } }))
jest.mock('@/features/account/data-access/account-store', () => ({ forgetAccount: () => undefined }))
jest.mock('@/features/account/data-access/device-key', () => ({ forgetDeviceKey: jest.fn(async () => undefined) }))
jest.mock('@/features/account/data-access/edge-account', () => ({
  deleteAccountOnEdge: jest.fn(async () => undefined),
}))
jest.mock('@/features/chats/data-access/chat-directory', () => ({ forgetChatsOnDevice: () => undefined }))
jest.mock('@/features/chats/data-access/use-conversation', () => ({ forgetClearedChats: () => undefined }))
jest.mock('@/features/messaging/data-access/inbox-binding', () => ({ forgetInboxLink: () => undefined }))
jest.mock('@/features/messaging/data-access/shared-messaging', () => ({
  endMessagingErase: () => undefined,
  eraseSharedMessaging: async () => [],
  openSharedMessaging: async () => undefined,
}))
// The door of the optional module: in a build with it, this step wipes the module's key (modules/practice-vault).
jest.mock('@/features/practice-vault-gate/gate', () => ({ forgetPracticeVault: jest.fn(async () => undefined) }))
jest.mock('@/features/wallet/util/format-error', () => ({ formatError: (error: unknown) => String(error) }))

const edge = jest.mocked(deleteAccountOnEdge)
const moduleKey = jest.mocked(forgetPracticeVault)
const deviceKey = jest.mocked(forgetDeviceKey)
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

  it('keeps everything on the phone, the key included, when Edge says no', async () => {
    edge.mockRejectedValueOnce(new Error('offline'))
    await expect(deleteAccount('olena', hooks())).rejects.toThrow('offline')
    expect(moduleKey).not.toHaveBeenCalled()
  })

  it('reports a key that could not be wiped and still wipes the rest', async () => {
    moduleKey.mockRejectedValueOnce(new Error('keystore busy'))
    await expect(deleteAccount('olena', hooks())).resolves.toEqual({ wiped: false })
    expect(deviceKey).toHaveBeenCalledTimes(1)
  })
})
