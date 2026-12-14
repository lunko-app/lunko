import { afterAll, beforeAll, describe, expect, it, jest } from '@jest/globals'
import { IDBFactory } from 'fake-indexeddb'

import { createEncryptedKVHub } from './encrypted-kv'
import { createIdbRecordStore, idbGet, idbPut, openIdb } from './idb'
import { LocalStoreSealed } from './port'
import { createBrowserSecureKV, createMemorySecureKV, createTauriSecureKV, type TauriInvoke } from './secure-kv'

describe('SecureKV over the desktop shell', () => {
  it('calls the four storage commands of the shell and nothing else', async () => {
    const values = new Map<string, string>()
    const invoke = jest.fn<TauriInvoke>(async (command, args) => {
      const key = args.key as string
      if (command === 'secure_kv_set') values.set(key, args.value as string)
      if (command === 'secure_kv_get') return values.get(key) ?? null
      if (command === 'secure_kv_delete') values.delete(key)
      if (command === 'secure_kv_clear') values.clear()
      return null
    })
    const kv = createTauriSecureKV(invoke)
    await kv.setItem('saved.seed.v1', 'a'.repeat(64))
    expect(await kv.getItem('saved.seed.v1')).toBe('a'.repeat(64))
    await kv.deleteItem('saved.seed.v1')
    expect(await kv.getItem('saved.seed.v1')).toBeNull()
    await kv.setItem('lunko.local-store.key.v1', 'b'.repeat(64))
    await kv.clear()
    expect(await kv.getItem('lunko.local-store.key.v1')).toBeNull()
    expect(new Set(invoke.mock.calls.map(([command]) => command))).toEqual(
      new Set(['secure_kv_set', 'secure_kv_get', 'secure_kv_delete', 'secure_kv_clear']),
    )
  })

  it('tells a value Windows no longer opens from a failure that may pass', async () => {
    const sealed = createTauriSecureKV(async () => {
      throw 'sealed'
    })
    await expect(sealed.getItem('lunko.local-store.key.v1')).rejects.toBeInstanceOf(LocalStoreSealed)
    const busy = createTauriSecureKV(async () => {
      throw 'unavailable'
    })
    const failure = await busy.getItem('lunko.local-store.key.v1').catch((error: unknown) => error)
    expect(failure).toBe('unavailable')
    expect(failure).not.toBeInstanceOf(LocalStoreSealed)
  })

  it('refuses a bad key or a large value before anything reaches the shell', async () => {
    const invoke = jest.fn<TauriInvoke>(async () => null)
    const kv = createTauriSecureKV(invoke)
    await expect(kv.getItem('../escape')).rejects.toThrow()
    await expect(kv.setItem('a b', 'x')).rejects.toThrow()
    await expect(kv.setItem('ok', 'x'.repeat(64 * 1024 + 1))).rejects.toThrow(RangeError)
    expect(invoke).not.toHaveBeenCalled()
  })

  it('passes a failure of the shell on, so the local store stays closed', async () => {
    const kv = createTauriSecureKV(async () => {
      throw new Error('unavailable')
    })
    await expect(kv.getItem('lunko.local-store.key.v1')).rejects.toThrow('unavailable')
  })
})

describe('SecureKV in a browser without the shell', () => {
  // A browser's IndexedDB keeps a CryptoKey as the key itself. The test runner's structuredClone is a
  // plain-object polyfill that would turn it into `{}`, so the key passes by reference here, as it
  // does in a browser; every other value is still cloned.
  const runnerClone = globalThis.structuredClone
  beforeAll(() => {
    globalThis.structuredClone = ((value: unknown, options?: StructuredSerializeOptions) =>
      value instanceof CryptoKey ? value : runnerClone(value, options)) as typeof structuredClone
  })
  afterAll(() => {
    globalThis.structuredClone = runnerClone
  })

  it('keeps values encrypted under a key the script cannot read', async () => {
    const factory = new IDBFactory()
    const kv = createBrowserSecureKV(factory)
    await kv.setItem('lunko.local-store.key.v1', 'f'.repeat(64))
    expect(await kv.getItem('lunko.local-store.key.v1')).toBe('f'.repeat(64))
    expect(await kv.getItem('absent')).toBeNull()

    const db = await openIdb(factory, 'lunko-secure-kv', 'secrets')
    const sealed = await idbGet<{ iv: Uint8Array; data: Uint8Array }>(db, 'secrets', 'lunko.local-store.key.v1')
    expect(sealed?.iv).toHaveLength(12)
    expect(Buffer.from(sealed?.data ?? []).toString('latin1')).not.toContain('f'.repeat(16))
    const wrapKey = await idbGet<CryptoKey>(db, 'secrets', '\u0000wrap-key.v1')
    expect(wrapKey?.extractable).toBe(false)
    await expect(globalThis.crypto.subtle.exportKey('raw', wrapKey as CryptoKey)).rejects.toThrow()
    db.close()

    // The same browser profile reads it back after a restart.
    expect(await createBrowserSecureKV(factory).getItem('lunko.local-store.key.v1')).toBe('f'.repeat(64))
    await kv.deleteItem('lunko.local-store.key.v1')
    expect(await kv.getItem('lunko.local-store.key.v1')).toBeNull()
  })

  it('forgets every value and its key when starting over', async () => {
    const factory = new IDBFactory()
    const kv = createBrowserSecureKV(factory)
    await kv.setItem('saved.seed.v1', 'seed')
    await kv.clear()
    expect(await kv.getItem('saved.seed.v1')).toBeNull()
    const db = await openIdb(factory, 'lunko-secure-kv', 'secrets')
    expect(await idbGet(db, 'secrets', '\u0000wrap-key.v1')).toBeUndefined()
    db.close()
    // A new key is made for what comes next.
    await kv.setItem('saved.seed.v1', 'fresh')
    expect(await kv.getItem('saved.seed.v1')).toBe('fresh')
  })

  it('stops, and makes no new key, when the stored key is not a key', async () => {
    const factory = new IDBFactory()
    const kv = createBrowserSecureKV(factory)
    await kv.setItem('saved.seed.v1', 'b'.repeat(64))
    const db = await openIdb(factory, 'lunko-secure-kv', 'secrets')
    await idbPut(db, 'secrets', '\u0000wrap-key.v1', { broken: true })

    const reopened = createBrowserSecureKV(factory)
    await expect(reopened.getItem('saved.seed.v1')).rejects.toThrow('cannot be opened')
    await expect(reopened.setItem('saved.seed.v1', 'c'.repeat(64))).rejects.toThrow('cannot be opened')
    expect(await idbGet(db, 'secrets', '\u0000wrap-key.v1')).toEqual({ broken: true })
    db.close()
  })
})

describe('EncryptedKV records in IndexedDB', () => {
  it('survive a restart and hold only an IV and ciphertext', async () => {
    const factory = new IDBFactory()
    const secureKV = createMemorySecureKV()
    const hub = createEncryptedKVHub({ records: createIdbRecordStore(factory), secureKV })
    await hub.open()
    hub.store('lunko-saved').set('saved.vault.v1', 'buy milk, call mum')
    await hub.flush()

    const db = await openIdb(factory, 'lunko-local-store', 'records')
    const tx = db.transaction('records', 'readonly')
    const all = await new Promise<{ iv: Uint8Array; data: Uint8Array }[]>((resolve, reject) => {
      const request = tx.objectStore('records').getAll()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    db.close()
    expect(all).toHaveLength(1)
    expect(Object.keys(all[0]).sort()).toEqual(['data', 'iv'])
    expect(Buffer.from(all[0].data).toString('utf8')).not.toContain('milk')

    const reopened = createEncryptedKVHub({ records: createIdbRecordStore(factory), secureKV })
    await reopened.open()
    expect(reopened.store('lunko-saved').getString('saved.vault.v1')).toBe('buy milk, call mum')
  })

  it('are all gone after starting over', async () => {
    const factory = new IDBFactory()
    const records = createIdbRecordStore(factory)
    const hub = createEncryptedKVHub({ records, secureKV: createMemorySecureKV() })
    await hub.open()
    hub.store('lunko-saved').set('saved.vault.v1', 'notes')
    hub.store('lunko-language').set('language', 'uk')
    await hub.flush()
    expect(await records.readAll()).toHaveLength(2)
    await records.clear()
    expect(await records.readAll()).toHaveLength(0)
  })
})
