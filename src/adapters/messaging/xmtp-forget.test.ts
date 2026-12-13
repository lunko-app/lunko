import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { forgetMessagingOnDevice } from './xmtp'

/** The phone in the test: the secure store and the folders of the app's files. */
const mockPhone = {
  folders: new Set<string>(),
  secure: new Map<string, string>(),
}

jest.mock('@xmtp/react-native-sdk', () => ({ Client: {}, generateInboxId: () => '', LocalSigningKey: {} }))
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => {
    mockPhone.secure.delete(key)
  },
  getItemAsync: async (key: string) => mockPhone.secure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockPhone.secure.set(key, value)
  },
}))
jest.mock('expo-file-system', () => {
  class Directory {
    readonly uri: string
    constructor(...parts: unknown[]) {
      this.uri = parts.map((part) => (typeof part === 'string' ? part : (part as { uri: string }).uri)).join('/')
    }
    get exists() {
      return mockPhone.folders.has(this.uri)
    }
    delete() {
      mockPhone.folders.delete(this.uri)
    }
  }
  return { Directory, Paths: { document: new Directory('file:///data/user/0/app.lunko/files') } }
})

const FILES = 'file:///data/user/0/app.lunko/files'

describe('messaging on a phone whose session did not open', () => {
  beforeEach(() => {
    mockPhone.folders = new Set([`${FILES}/xmtp_db`, `${FILES}/saved-media`])
    mockPhone.secure = new Map([
      ['messaging.identity-key', 'aa'],
      ['messaging.database-key', 'bb'],
      ['chats.contacts', '{}'],
    ])
  })

  it('loses both keys and the whole folder of the messaging database at account deletion', async () => {
    await forgetMessagingOnDevice()
    expect([...mockPhone.secure.keys()]).toEqual(['chats.contacts'])
    expect([...mockPhone.folders]).toEqual([`${FILES}/saved-media`])
  })

  it('loses the keys when no database was ever made', async () => {
    mockPhone.folders.delete(`${FILES}/xmtp_db`)
    await expect(forgetMessagingOnDevice()).resolves.toBeUndefined()
    expect(mockPhone.secure.has('messaging.identity-key')).toBe(false)
    expect(mockPhone.secure.has('messaging.database-key')).toBe(false)
  })
})
