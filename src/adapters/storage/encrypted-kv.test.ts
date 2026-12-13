import { describe, expect, it } from '@jest/globals'

import { createEncryptedKVHub, createMemoryRecordStore, LOCAL_STORE_KEY_SLOT } from './encrypted-kv'
import { type KVRecord, LocalStoreSealed, LocalStoreUnavailable, type SecureKV } from './port'
import { createMemorySecureKV } from './secure-kv'

const MARKER = 'note-marker-7f3a: the meeting is at nine'

function bytesContain(haystack: Uint8Array, needle: string): boolean {
  const text = Buffer.from(haystack).toString('latin1')
  return text.includes(needle) || Buffer.from(haystack).toString('utf8').includes(needle)
}

function anyRecordContains(records: KVRecord[], needle: string): boolean {
  return records.some((record) => record.id.includes(needle) || bytesContain(record.data, needle))
}

describe('EncryptedKV', () => {
  it('keeps values across a restart and puts only ciphertext on disk', async () => {
    const secureKV = createMemorySecureKV()
    const records = createMemoryRecordStore()
    const first = createEncryptedKVHub({ records, secureKV })
    await first.open()
    const notes = first.store('lunko-saved')
    notes.set('saved.vault.v1', MARKER)
    first.store('lunko-look').set('look', 'twilight')
    first.store('lunko-dev').set('taps', 7)
    first.store('lunko-money').set('practice', true)
    await first.flush()

    const onDisk = records.snapshot()
    expect(onDisk).toHaveLength(4)
    for (const record of onDisk) {
      expect(record.id).toMatch(/^[0-9a-f]{64}$/)
      expect(record.iv).toHaveLength(12)
    }
    // Neither the values nor the names of stores and keys are readable on disk.
    for (const needle of [MARKER, 'twilight', 'lunko-saved', 'saved.vault.v1', 'lunko-look', 'look']) {
      expect(anyRecordContains(onDisk, needle)).toBe(false)
    }

    const second = createEncryptedKVHub({ records, secureKV })
    await second.open()
    expect(second.store('lunko-saved').getString('saved.vault.v1')).toBe(MARKER)
    expect(second.store('lunko-look').getString('look')).toBe('twilight')
    expect(second.store('lunko-dev').getNumber('taps')).toBe(7)
    expect(second.store('lunko-money').getBoolean('practice')).toBe(true)
    expect(second.unreadableRecords).toBe(0)
  })

  it('makes its key in SecureKV once and never writes it to the record store', async () => {
    const secureKV = createMemorySecureKV()
    const records = createMemoryRecordStore()
    const hub = createEncryptedKVHub({ records, secureKV })
    await hub.open()
    const key = secureKV.dump().get(LOCAL_STORE_KEY_SLOT)
    expect(key).toMatch(/^[0-9a-f]{64}$/)
    hub.store('a').set('b', 'c')
    await hub.flush()
    expect(anyRecordContains(records.snapshot(), key as string)).toBe(false)

    await createEncryptedKVHub({ records, secureKV }).open()
    expect(secureKV.dump().get(LOCAL_STORE_KEY_SLOT)).toBe(key)
  })

  it('reads typed values as MMKV does', async () => {
    const hub = createEncryptedKVHub({ records: createMemoryRecordStore(), secureKV: createMemorySecureKV() })
    await hub.open()
    const store = hub.store('typed')
    store.set('n', 3)
    store.set('s', '3')
    store.set('b', false)
    expect(store.getString('n')).toBeUndefined()
    expect(store.getNumber('s')).toBeUndefined()
    expect(store.getBoolean('b')).toBe(false)
    expect(store.getAllKeys().sort()).toEqual(['b', 'n', 's'])
    expect(store.contains('s')).toBe(true)
    expect(() => store.set('x', {} as unknown as string)).toThrow(TypeError)
  })

  it('removes records from disk and clears one store without touching another', async () => {
    const secureKV = createMemorySecureKV()
    const records = createMemoryRecordStore()
    const hub = createEncryptedKVHub({ records, secureKV })
    await hub.open()
    hub.store('one').set('a', '1')
    hub.store('one').set('b', '2')
    hub.store('two').set('a', '3')
    await hub.flush()
    expect(records.snapshot()).toHaveLength(3)

    expect(hub.store('one').remove('a')).toBe(true)
    expect(hub.store('one').remove('a')).toBe(false)
    await hub.flush()
    expect(records.snapshot()).toHaveLength(2)

    hub.store('one').clearAll()
    await hub.flush()
    expect(records.snapshot()).toHaveLength(1)

    const reopened = createEncryptedKVHub({ records, secureKV })
    await reopened.open()
    expect(reopened.store('one').getAllKeys()).toEqual([])
    expect(reopened.store('two').getString('a')).toBe('3')
  })

  it('keeps writes made before it opens and lets them win over older values on disk', async () => {
    const secureKV = createMemorySecureKV()
    const records = createMemoryRecordStore()
    const first = createEncryptedKVHub({ records, secureKV })
    await first.open()
    first.store('look').set('theme', 'daylight')
    first.store('look').set('accent', 'violet')
    await first.flush()

    const second = createEncryptedKVHub({ records, secureKV })
    const look = second.store('look')
    look.set('theme', 'twilight')
    await second.open()
    expect(look.getString('theme')).toBe('twilight')
    expect(look.getString('accent')).toBe('violet')
    await second.flush()

    const third = createEncryptedKVHub({ records, secureKV })
    await third.open()
    expect(third.store('look').getString('theme')).toBe('twilight')
  })

  it('tells listeners about every change', async () => {
    const hub = createEncryptedKVHub({ records: createMemoryRecordStore(), secureKV: createMemorySecureKV() })
    await hub.open()
    const seen: string[] = []
    const listener = hub.store('s').addOnValueChangedListener((key) => seen.push(key))
    hub.store('s').set('a', 'x')
    hub.store('s').remove('a')
    listener.remove()
    hub.store('s').set('b', 'y')
    expect(seen).toEqual(['a', 'a'])
  })

  it('leaves a record it cannot decrypt as it is and does not show it', async () => {
    const secureKV = createMemorySecureKV()
    const records = createMemoryRecordStore()
    const hub = createEncryptedKVHub({ records, secureKV })
    await hub.open()
    hub.store('s').set('k', 'value')
    await hub.flush()
    const [record] = records.snapshot()
    const tampered = new Uint8Array(record.data)
    tampered[0] ^= 0xff
    await records.put({ ...record, data: tampered })

    const reopened = createEncryptedKVHub({ records, secureKV })
    await reopened.open()
    expect(reopened.store('s').getString('k')).toBeUndefined()
    expect(reopened.unreadableRecords).toBe(1)
    expect(records.snapshot()).toHaveLength(1)
  })

  it('refuses a record moved to another id', async () => {
    const secureKV = createMemorySecureKV()
    const records = createMemoryRecordStore()
    const hub = createEncryptedKVHub({ records, secureKV })
    await hub.open()
    hub.store('s').set('real', 'secret')
    hub.store('s').set('other', 'x')
    await hub.flush()
    const [a, b] = records.snapshot()
    await records.put({ data: a.data, id: b.id, iv: a.iv })

    const reopened = createEncryptedKVHub({ records, secureKV })
    await reopened.open()
    expect(reopened.unreadableRecords).toBe(1)
  })

  it('cannot read records under another key', async () => {
    const records = createMemoryRecordStore()
    const hub = createEncryptedKVHub({ records, secureKV: createMemorySecureKV() })
    await hub.open()
    hub.store('s').set('k', MARKER)
    await hub.flush()

    const stranger = createEncryptedKVHub({ records, secureKV: createMemorySecureKV() })
    await stranger.open()
    expect(stranger.store('s').getString('k')).toBeUndefined()
    expect(stranger.unreadableRecords).toBe(1)
  })

  it('stays closed and writes nothing when the system store fails', async () => {
    const failing: SecureKV = {
      clear: async () => undefined,
      deleteItem: async () => undefined,
      getItem: async () => {
        throw new Error('no answer')
      },
      setItem: async () => undefined,
    }
    const records = createMemoryRecordStore()
    const hub = createEncryptedKVHub({ records, secureKV: failing })
    hub.store('s').set('early', 'x')
    await expect(hub.open()).rejects.toBeInstanceOf(LocalStoreUnavailable)
    expect(hub.state).toBe('unavailable')
    hub.store('s').set('late', 'y')
    await hub.flush()
    expect(records.snapshot()).toHaveLength(0)
    // The window still works for this run, in memory.
    expect(hub.store('s').getString('late')).toBe('y')
  })

  it('says the key is sealed, not just unavailable, and writes nothing', async () => {
    const sealed: SecureKV = {
      clear: async () => undefined,
      deleteItem: async () => undefined,
      getItem: async () => {
        throw new LocalStoreSealed()
      },
      setItem: async () => {
        throw new Error('a sealed key is never replaced')
      },
    }
    const records = createMemoryRecordStore()
    const hub = createEncryptedKVHub({ records, secureKV: sealed })
    await expect(hub.open()).rejects.toBeInstanceOf(LocalStoreSealed)
    expect(hub.state).toBe('unavailable')
    hub.store('s').set('k', 'v')
    await hub.flush()
    expect(records.snapshot()).toHaveLength(0)
  })

  it('stays closed when the system store does not keep the key', async () => {
    const forgetful: SecureKV = {
      clear: async () => undefined,
      deleteItem: async () => undefined,
      getItem: async () => null,
      setItem: async () => undefined,
    }
    const hub = createEncryptedKVHub({ records: createMemoryRecordStore(), secureKV: forgetful })
    await expect(hub.open()).rejects.toBeInstanceOf(LocalStoreUnavailable)
  })

  it('refuses a stored key of the wrong shape instead of replacing it', async () => {
    const secureKV = createMemorySecureKV({ [LOCAL_STORE_KEY_SLOT]: 'not-a-key' })
    const hub = createEncryptedKVHub({ records: createMemoryRecordStore(), secureKV })
    await expect(hub.open()).rejects.toBeInstanceOf(LocalStoreUnavailable)
    expect(secureKV.dump().get(LOCAL_STORE_KEY_SLOT)).toBe('not-a-key')
  })

  it('uses a fresh IV for every write of the same value', async () => {
    const records = createMemoryRecordStore()
    const hub = createEncryptedKVHub({ records, secureKV: createMemorySecureKV() })
    await hub.open()
    hub.store('s').set('k', 'same')
    await hub.flush()
    const first = records.snapshot()[0]
    hub.store('s').set('k', 'same')
    await hub.flush()
    const second = records.snapshot()[0]
    expect(second.id).toBe(first.id)
    expect(Buffer.from(second.iv).equals(Buffer.from(first.iv))).toBe(false)
    expect(Buffer.from(second.data).equals(Buffer.from(first.data))).toBe(false)
  })
})
