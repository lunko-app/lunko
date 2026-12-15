import { afterAll, beforeEach, describe, expect, it, jest } from '@jest/globals'

import {
  decryptSavedBytes,
  decryptSavedPayload,
  encryptSavedBytes,
  encryptSavedPayload,
  type SavedKeyStore,
  SavedPhotoNotCleaned,
  setSavedKeyStore,
} from '@/adapters/saved-storage/local-saved-storage'

import {
  $savedVault,
  addSavedFolder,
  ensureSavedLoaded,
  exportSavedAsMarkdown,
  filterSavedItems,
  forgetSavedOnDevice,
  readRawSavedCiphertextForTest,
  removeSavedFolder,
  removeSavedItem,
  retrySavedLoad,
  saveAssetCard,
  savedAssetDeltaPercent,
  saveTextEntry,
  SavedUnavailable,
  pickAndSavePhoto,
} from './saved-store'

const mockPhoto = {
  copied: [] as string[],
  dropped: [] as string[],
  read: [] as string[],
  reencode: true,
  written: [] as { uri: string; content: Uint8Array }[],
}
/** The re-encoded photo's bytes: a JPEG header and a recognisable run. */
const mockCleanBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array<number>(64).fill(0x2a)])
const PICKED = 'file:///cache/ImagePicker/original.jpg'
const CLEANED = 'file:///cache/ImageManipulator/clean.jpg'

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: async () => ({
    assets: [{ uri: 'file:///cache/ImagePicker/original.jpg', width: 4000 }],
    canceled: false,
  }),
}))

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: {
    manipulate: () => {
      if (!mockPhoto.reencode) throw new Error('cannot decode')
      return {
        release: () => undefined,
        renderAsync: async () => ({
          release: () => undefined,
          saveAsync: async () => ({ uri: 'file:///cache/ImageManipulator/clean.jpg' }),
        }),
        resize: () => undefined,
      }
    },
  },
  SaveFormat: { JPEG: 'jpeg' },
}))

jest.mock('expo-file-system', () => {
  class Directory {
    exists = false
    create() {}
    delete() {}
  }
  class File {
    readonly uri: string
    constructor(...parts: unknown[]) {
      const last = parts[parts.length - 1]
      this.uri = typeof last === 'string' ? last : 'file:///unknown'
    }
    /** The picker's and the re-encoder's files sit in the cache folder until the app drops them. */
    get exists() {
      return this.uri.startsWith('file:///cache/') && !mockPhoto.dropped.includes(this.uri)
    }
    async copy(target: { uri: string }) {
      mockPhoto.copied.push(`${this.uri} -> ${target.uri}`)
    }
    async bytes() {
      mockPhoto.read.push(this.uri)
      return mockCleanBytes
    }
    async write(content: Uint8Array) {
      mockPhoto.written.push({ content, uri: this.uri })
    }
    delete() {
      mockPhoto.dropped.push(this.uri)
    }
  }
  return { Directory, File, Paths: { cache: { uri: 'file:///cache/' }, document: 'file:///documents' } }
})

/** A key store held in the test, standing in for the OS keystore. */
function memoryKeyStore(): SavedKeyStore & { value: string | null } {
  const store = {
    read: async () => store.value,
    remove: async () => {
      store.value = null
    },
    value: null as string | null,
    write: async (next: string) => {
      store.value = next
    },
  }
  return store
}

let keys = memoryKeyStore()

describe('Saved personal encrypted space', () => {
  beforeEach(async () => {
    keys = memoryKeyStore()
    setSavedKeyStore(keys)
    await forgetSavedOnDevice()
    setSavedKeyStore(keys)
  })

  afterAll(() => {
    setSavedKeyStore(null)
  })

  it('encrypts saved notes, folders, and asset cards with AES-256-GCM leaving zero plaintext at rest', async () => {
    const folder = await addSavedFolder('Kyiv Trip 2027')
    expect(folder).not.toBeNull()

    await saveTextEntry({
      body: 'Secret train ticket code XZ-9482-PRIVATE',
      folderId: folder?.id ?? null,
      title: 'Passport & Train',
    })

    await saveAssetCard({
      assetKind: 'stock',
      mint: 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh',
      multiplierAtSave: 1.0,
      name: 'NVIDIA xStock',
      note: 'Private thesis: watch datacenter margin',
      priceAtSaveUsd: 135.5,
      symbol: 'NVDAx',
    })

    const rawCiphertext = readRawSavedCiphertextForTest()
    expect(rawCiphertext).toBeDefined()
    expect(rawCiphertext?.startsWith('v1:')).toBe(true)
    expect(rawCiphertext).not.toContain('XZ-9482-PRIVATE')
    expect(rawCiphertext).not.toContain('Passport & Train')
    expect(rawCiphertext).not.toContain('Kyiv Trip 2027')
    expect(rawCiphertext).not.toContain('datacenter margin')
    expect(rawCiphertext).not.toContain('NVDAx')

    // Simulate app cold-restart by resetting in-memory atom without wiping storage.
    $savedVault.set({ failed: false, folders: [], items: [], loaded: false })
    await ensureSavedLoaded()

    const state = $savedVault.get()
    expect(state.loaded).toBe(true)
    expect(state.failed).toBe(false)
    expect(state.folders.map((f) => f.name)).toEqual(['Kyiv Trip 2027'])
    expect(state.items).toHaveLength(2)
    expect(state.items[0]?.kind).toBe('asset')
    expect(state.items[1]?.kind).toBe('note')
  })

  it('rejects tampered AES-GCM ciphertext or wrong key seed', async () => {
    const seedA = '11'.repeat(32)
    const seedB = '22'.repeat(32)
    const envelope = await encryptSavedPayload('{"v":1,"folders":[],"items":[]}', seedA)
    expect(await decryptSavedPayload(envelope, seedA)).toBe('{"v":1,"folders":[],"items":[]}')
    expect(await decryptSavedPayload(envelope, seedB)).toBeNull()

    const flippedLastByte = envelope.slice(0, -2) + (envelope.endsWith('00') ? 'ff' : '00')
    expect(await decryptSavedPayload(flippedLastByte, seedA)).toBeNull()
  })

  it('auto-classifies standalone URLs, edits notes, filters by folder/search, and exports clean Markdown', async () => {
    const folder = await addSavedFolder('Research')
    const link = await saveTextEntry({
      body: 'https://solanamobile.com/grants',
      folderId: null,
      title: '',
    })
    expect(link?.kind).toBe('link')

    const note = await saveTextEntry({
      body: 'Check hardware wallet capabilities',
      folderId: folder?.id ?? null,
      title: 'Seeker checklist',
    })
    expect(note?.kind).toBe('note')

    if (note) {
      await saveTextEntry({
        body: 'Check Seed Vault capabilities & MWA 2.0',
        folderId: folder?.id ?? null,
        id: note.id,
        title: 'Seeker checklist v2',
      })
    }

    const state = $savedVault.get()
    expect(filterSavedItems(state.items, 'inbox', '')).toHaveLength(1)
    expect(filterSavedItems(state.items, `folder:${folder?.id ?? ''}`, '')).toHaveLength(1)
    expect(filterSavedItems(state.items, 'all', 'MWA 2.0')).toHaveLength(1)
    expect(filterSavedItems(state.items, 'all', 'nonexistent')).toHaveLength(0)

    const md = exportSavedAsMarkdown({
      folders: state.folders,
      inboxLabel: 'Inbox',
      items: state.items,
    })
    expect(md).toContain('# LUNKO · Saved')
    expect(md).toContain('Seeker checklist v2')
    expect(md).toContain('_Research ·')
    expect(md).toContain('https://solanamobile.com/grants')

    if (folder) await removeSavedFolder(folder.id)
    // Removing a folder moves its items safely back into Inbox rather than losing notes.
    expect($savedVault.get().items.every((item) => item.folderId === null)).toBe(true)

    if (note) await removeSavedItem(note.id)
    expect($savedVault.get().items).toHaveLength(1)
  })

  it('computes honest percentage change since an asset card was saved', () => {
    expect(savedAssetDeltaPercent(100, 118.5)).toBeCloseTo(18.5, 5)
    expect(savedAssetDeltaPercent(200, 180)).toBeCloseTo(-10, 5)
    expect(savedAssetDeltaPercent(null, 150)).toBeNull()
    expect(savedAssetDeltaPercent(100, null)).toBeNull()
    expect(savedAssetDeltaPercent(0, 150)).toBeNull()
  })

  it('stays closed when the key store is missing, and never invents a key in memory', async () => {
    setSavedKeyStore({
      read: async () => {
        throw new Error('keystore unavailable')
      },
      remove: async () => undefined,
      write: async () => {
        throw new Error('keystore unavailable')
      },
    })
    $savedVault.set({ failed: false, folders: [], items: [], loaded: false })
    await ensureSavedLoaded()

    expect($savedVault.get()).toMatchObject({ failed: true, items: [], loaded: true })
    await expect(saveTextEntry({ body: 'Should never be written', folderId: null, title: '' })).rejects.toBeInstanceOf(
      SavedUnavailable,
    )
    await expect(addSavedFolder('Never')).rejects.toBeInstanceOf(SavedUnavailable)
    expect(readRawSavedCiphertextForTest()).toBeUndefined()
  })

  it('opens on «Try again» once the key store answers, without a restart', async () => {
    await saveTextEntry({ body: 'Still here', folderId: null, title: 'Kept' })
    let down = true
    setSavedKeyStore({
      read: async () => {
        if (down) throw new Error('keystore unavailable')
        return keys.read()
      },
      remove: keys.remove,
      write: keys.write,
    })
    $savedVault.set({ failed: false, folders: [], items: [], loaded: false })
    await ensureSavedLoaded()
    expect($savedVault.get().failed).toBe(true)

    down = false
    await retrySavedLoad()
    expect($savedVault.get()).toMatchObject({ failed: false, loaded: true })
    expect($savedVault.get().items.map((item) => ('title' in item ? item.title : null))).toEqual(['Kept'])
  })

  it('stays closed when the key store does not keep the key it was given', async () => {
    setSavedKeyStore({ read: async () => null, remove: async () => undefined, write: async () => undefined })
    $savedVault.set({ failed: false, folders: [], items: [], loaded: false })
    await ensureSavedLoaded()
    expect($savedVault.get().failed).toBe(true)
  })

  it('never treats a stored vault that does not decrypt as empty, and never overwrites it', async () => {
    await saveTextEntry({ body: 'Keep me', folderId: null, title: 'Kept' })
    const stored = readRawSavedCiphertextForTest()
    expect(stored).toBeDefined()

    // Another key on the phone (for example after the keystore was reset): the old vault must stay.
    keys.value = '33'.repeat(32)
    setSavedKeyStore(keys)
    $savedVault.set({ failed: false, folders: [], items: [], loaded: false })
    await ensureSavedLoaded()

    expect($savedVault.get().failed).toBe(true)
    await expect(saveTextEntry({ body: 'Overwrite?', folderId: null, title: '' })).rejects.toBeInstanceOf(
      SavedUnavailable,
    )
    expect(readRawSavedCiphertextForTest()).toBe(stored)
  })

  it('does not save a photo that could not be re-encoded on the phone', async () => {
    mockPhoto.copied = []
    mockPhoto.dropped = []
    mockPhoto.reencode = false
    await ensureSavedLoaded()
    const before = $savedVault.get().items.length

    await expect(pickAndSavePhoto({ folderId: null })).rejects.toBeInstanceOf(SavedPhotoNotCleaned)
    expect($savedVault.get().items).toHaveLength(before)
    // The original, which may still carry its location, is never copied in, and the picker's copy goes.
    expect(mockPhoto.copied).toEqual([])
    expect(mockPhoto.dropped).toEqual([PICKED])
  })

  it('keeps only the re-encoded copy of a photo, encrypted', async () => {
    mockPhoto.copied = []
    mockPhoto.dropped = []
    mockPhoto.read = []
    mockPhoto.written = []
    mockPhoto.reencode = true
    const keys = memoryKeyStore()
    setSavedKeyStore(keys)
    const saved = await pickAndSavePhoto({ folderId: null })

    expect(saved?.kind).toBe('photo')
    // Only the re-encoded file is read; nothing is copied in as it is.
    expect(mockPhoto.read).toEqual([CLEANED])
    expect(mockPhoto.copied).toEqual([])
    expect(mockPhoto.written).toHaveLength(1)
    const written = mockPhoto.written[0] as { uri: string; content: Uint8Array }
    expect(written.uri.endsWith('.lks')).toBe(true)
    expect(saved?.kind === 'photo' ? saved.localUri : '').toBe(written.uri)
    // Not the photo's bytes on disk: no JPEG header, no run of the original.
    expect(Array.from(written.content.slice(12, 16))).not.toEqual([0xff, 0xd8, 0xff, 0xe0])
    expect(Buffer.from(written.content).includes(Buffer.from(new Array<number>(16).fill(0x2a)))).toBe(false)
    // And it opens back to the very same photo with the key on this phone.
    expect(await decryptSavedBytes(written.content, keys.value as string)).toEqual(mockCleanBytes)
    // Nothing of the photo stays in the cache folder: the picker's copy and the re-encoded file go.
    expect(mockPhoto.dropped).toEqual([PICKED, CLEANED])
  })

  it('does not open a photo blob that was changed', async () => {
    const seed = 'ab'.repeat(32)
    const blob = await encryptSavedBytes(mockCleanBytes, seed)
    const changed = blob.slice()
    changed[20] = (changed[20] as number) ^ 1
    expect(await decryptSavedBytes(changed, seed)).toBeNull()
    expect(await decryptSavedBytes(blob, 'cd'.repeat(32))).toBeNull()
    expect(await decryptSavedBytes(blob, seed)).toEqual(mockCleanBytes)
  })
})
