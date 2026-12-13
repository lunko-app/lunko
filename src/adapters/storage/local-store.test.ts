import { afterEach, describe, expect, it } from '@jest/globals'

import { createMemoryRecordStore, LOCAL_STORE_KEY_SLOT } from './encrypted-kv'
import { $localStoreSealed, configureLocalStore, prepareLocalStore, startOverOnThisComputer } from './local-store'
import { LocalStoreSealed, type SecureKV } from './port'
import { createMemorySecureKV } from './secure-kv'

// After a Windows password reset the window's sealed key no longer opens: the window learns it is
// sealed (not a passing failure), and starting over forgets every secret and record on this computer.

function sealedSecureKV(): SecureKV & { cleared: number } {
  const kv = {
    cleared: 0,
    async clear() {
      kv.cleared += 1
    },
    deleteItem: async () => undefined,
    getItem: async (): Promise<string | null> => {
      throw new LocalStoreSealed()
    },
    setItem: async () => undefined,
  }
  return kv
}

afterEach(() => {
  $localStoreSealed.set(false)
})

describe('the local store of the window', () => {
  it('marks the window sealed when the system keeps the key but will not open it', async () => {
    configureLocalStore({ records: createMemoryRecordStore(), secureKV: sealedSecureKV() })
    await expect(prepareLocalStore()).rejects.toBeInstanceOf(LocalStoreSealed)
    expect($localStoreSealed.get()).toBe(true)
  })

  it('does not mark it sealed for a failure that may pass', async () => {
    const busy: SecureKV = {
      clear: async () => undefined,
      deleteItem: async () => undefined,
      getItem: async () => {
        throw new Error('the disk did not answer')
      },
      setItem: async () => undefined,
    }
    configureLocalStore({ records: createMemoryRecordStore(), secureKV: busy })
    await expect(prepareLocalStore()).rejects.toThrow()
    expect($localStoreSealed.get()).toBe(false)
  })

  it('starts over: every secret and record goes, and the next opening finds an empty store', async () => {
    const secureKV = createMemorySecureKV()
    const records = createMemoryRecordStore()
    const hub = configureLocalStore({ records, secureKV })
    await hub.open()
    hub.store('lunko-saved').set('saved.vault.v1', 'notes')
    await hub.flush()
    await secureKV.setItem('saved.seed.v1', 'seed')
    const oldKey = secureKV.dump().get(LOCAL_STORE_KEY_SLOT)
    expect(records.snapshot()).toHaveLength(1)

    await startOverOnThisComputer()
    expect(secureKV.dump().size).toBe(0)
    expect(records.snapshot()).toHaveLength(0)

    const fresh = configureLocalStore({ records, secureKV })
    await fresh.open()
    expect(fresh.store('lunko-saved').getString('saved.vault.v1')).toBeUndefined()
    expect(secureKV.dump().get(LOCAL_STORE_KEY_SLOT)).not.toBe(oldKey)
  })

  it('clears a sealed store too, without reading it first', async () => {
    const secureKV = sealedSecureKV()
    configureLocalStore({ records: createMemoryRecordStore(), secureKV })
    await startOverOnThisComputer()
    expect(secureKV.cleared).toBe(1)
  })
})
