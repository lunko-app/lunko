import { describe, expect, it, jest } from '@jest/globals'

import type { PhoneStore } from '@/adapters/storage/phone-store'

import { chatMemoryOf } from './chat-memory'

jest.mock('@/adapters/storage/phone-store', () => ({ openPhoneStore: () => undefined }))

// What the phone keeps for the new-device check: each chat's devices and a held text, per account, in one store.

function fakeStore(): PhoneStore & { values: Map<string, string> } {
  const values = new Map<string, string>()
  return {
    clearAll: () => values.clear(),
    contains: (key) => values.has(key),
    getAllKeys: () => [...values.keys()],
    getBoolean: () => undefined,
    getNumber: () => undefined,
    getString: (key) => values.get(key),
    remove: (key) => values.delete(key),
    set: (key, value) => void values.set(key, String(value)),
    values,
  }
}

describe('the devices of a chat', () => {
  it('knows nothing of a chat at first, then every device added, once', () => {
    const { devices } = chatMemoryOf('me', fakeStore())

    expect(devices.read('chat-1')).toBeNull()
    devices.add('chat-1', ['m1'])
    devices.add('chat-1', ['m2'])
    expect(devices.read('chat-1')).toEqual(new Set(['m1', 'm2']))
    devices.add('chat-1', ['m2', 'm1'])
    expect([...(devices.read('chat-1') ?? [])].sort()).toEqual(['m1', 'm2'])
  })

  it('forgets devices that left a chat, and knows nothing of a chat by forgetting', () => {
    const store = fakeStore()
    const { devices } = chatMemoryOf('me', store)
    devices.add('chat-1', ['m1', 'm2'])
    devices.remove('chat-1', ['m1'])
    expect(devices.read('chat-1')).toEqual(new Set(['m2']))
    devices.remove('chat-2', ['m1'])
    expect(devices.read('chat-2')).toBeNull()
  })

  it('an empty list still says the chat was checked', () => {
    const { devices } = chatMemoryOf('me', fakeStore())
    devices.add('chat-1', [])
    expect(devices.read('chat-1')).toEqual(new Set())
  })

  it('keeps each account and each chat apart', () => {
    const store = fakeStore()
    chatMemoryOf('me', store).devices.add('chat-1', ['m1'])

    expect(chatMemoryOf('me', store).devices.read('chat-2')).toBeNull()
    expect(chatMemoryOf('someone else', store).devices.read('chat-1')).toBeNull()
  })

  it('reads a broken record as nothing remembered', () => {
    const store = fakeStore()
    store.values.set('devices.me.chat-1', '{broken')
    expect(chatMemoryOf('me', store).devices.read('chat-1')).toBeNull()
  })
})

describe('held texts', () => {
  const text = (id: string) => ({ atMs: 1, id, peerInboxId: 'marta', text: `text ${id}` })

  it('holds texts until each is dropped, and leaves nothing behind', () => {
    const store = fakeStore()
    const { held } = chatMemoryOf('me', store)

    held.put(text('a'))
    held.put(text('b'))
    held.put(text('a'))
    expect(held.list().map((item) => item.id)).toEqual(['b', 'a'])
    held.drop('b')
    held.drop('a')
    expect(held.list()).toEqual([])
    expect(store.values.size).toBe(0)
  })

  it('keeps each account apart and reads a broken record as nothing held', () => {
    const store = fakeStore()
    chatMemoryOf('me', store).held.put(text('a'))
    expect(chatMemoryOf('someone else', store).held.list()).toEqual([])

    store.values.set('held.me', '[{"id":1}]')
    expect(chatMemoryOf('me', store).held.list()).toEqual([])
  })
})

describe('the chats a revoked device still has to leave', () => {
  const list = { at: 5, chats: ['chat-1'], devices: ['lost'] }

  it('survives a restart, per account, and leaves nothing behind once empty', () => {
    const store = fakeStore()
    chatMemoryOf('me', store).revoked.write(list)
    expect(chatMemoryOf('me', store).revoked.read()).toEqual(list)
    expect(chatMemoryOf('someone else', store).revoked.read()).toBeNull()
    // A list that could not be read yet is kept as such, never as an empty one.
    chatMemoryOf('me', store).revoked.write({ ...list, chats: null })
    expect(chatMemoryOf('me', store).revoked.read()).toEqual({ ...list, chats: null })
    chatMemoryOf('me', store).revoked.write(null)
    expect(store.values.size).toBe(0)
  })

  it('reads a broken record as nothing to do', () => {
    const store = fakeStore()
    store.values.set('revoked.me', JSON.stringify({ at: 5, chats: 'chat-1' }))
    expect(chatMemoryOf('me', store).revoked.read()).toBeNull()
  })
})
