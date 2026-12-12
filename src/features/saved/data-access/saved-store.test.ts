import { beforeEach, describe, expect, it } from '@jest/globals'

import { decryptSavedPayload, encryptSavedPayload } from '@/adapters/saved-storage/local-saved-storage'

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
  saveAssetCard,
  savedAssetDeltaPercent,
  saveTextEntry,
} from './saved-store'

describe('T-137 Saved personal encrypted space', () => {
  beforeEach(async () => {
    await forgetSavedOnDevice()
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
    $savedVault.set({ folders: [], items: [], loaded: false })
    await ensureSavedLoaded()

    const state = $savedVault.get()
    expect(state.loaded).toBe(true)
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
})
