import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { useEffect } from 'react'

import {
  deleteLocalSavedPhoto,
  encryptPlainSavedPhoto,
  forgetSavedStorage,
  hasPlainSavedPhotos,
  isPlainSavedPhoto,
  pickLocalSavedPhoto,
  readEncryptedSavedJson,
  readRawSavedCiphertextForTest,
  writeEncryptedSavedJson,
} from '@/adapters/saved-storage/local-saved-storage'
import { forgetShownSavedPhotos } from '@/features/saved/data-access/use-saved-photo'

// "Saved": a personal notebook on the phone. Notes, links, custom folders and Saved Living Cards
// (with a private note, the price at save time and an optional Token-2022 multiplier baseline) and
// photos are encrypted on the phone and stay on it. Nothing here is uploaded to Lunko Edge or XMTP.
// When the vault cannot be opened, Saved shows an error and takes no writes, so nothing is lost or
// overwritten.

export type SavedBuiltinView = 'all' | 'inbox' | 'notes' | 'assets'
export type SavedFolderFilter = SavedBuiltinView | `folder:${string}`

export interface SavedFolder {
  readonly id: string
  readonly name: string
  readonly createdAtMs: number
}

export interface SavedNoteItem {
  readonly id: string
  readonly kind: 'note'
  readonly title: string
  readonly body: string
  /** Null means «Вхідні» / "Inbox". */
  readonly folderId: string | null
  readonly createdAtMs: number
  readonly updatedAtMs: number
}

export interface SavedLinkItem {
  readonly id: string
  readonly kind: 'link'
  readonly url: string
  readonly title: string
  readonly note: string
  readonly folderId: string | null
  readonly createdAtMs: number
  readonly updatedAtMs: number
}

export interface SavedPhotoItem {
  readonly id: string
  readonly kind: 'photo'
  readonly localUri: string
  readonly caption: string
  readonly folderId: string | null
  readonly createdAtMs: number
  readonly updatedAtMs: number
}

export interface SavedAssetCardItem {
  readonly id: string
  readonly kind: 'asset'
  /** Canonical Solana mint address (or coin id when `mint` is absent). */
  readonly mint: string
  readonly coinId: string | null
  readonly assetKind: 'coin' | 'token' | 'stock'
  readonly symbol: string
  readonly name: string
  readonly image: string | null
  /** USD reference price from Lunko Edge at the moment of saving; null when saved offline. */
  readonly priceAtSaveUsd: number | null
  /** SPL Token-2022 `scaledUiAmount` multiplier recorded on save/purchase. */
  readonly multiplierAtSave: number | null
  readonly note: string
  readonly folderId: string | null
  readonly createdAtMs: number
  readonly updatedAtMs: number
}

export type SavedItem = SavedNoteItem | SavedLinkItem | SavedPhotoItem | SavedAssetCardItem

export interface SavedVaultState {
  readonly loaded: boolean
  /** The vault did not open on this phone (no key, or a stored vault that does not decrypt). */
  readonly failed: boolean
  readonly folders: readonly SavedFolder[]
  readonly items: readonly SavedItem[]
}

interface PersistedVaultV1 {
  readonly v: 1
  readonly folders: readonly SavedFolder[]
  readonly items: readonly SavedItem[]
}

/** Saved did not open on this phone, so nothing can be written to it. */
export class SavedUnavailable extends Error {
  constructor() {
    super('Saved did not open on this phone.')
    this.name = 'SavedUnavailable'
  }
}

const EMPTY_STATE: SavedVaultState = {
  failed: false,
  folders: [],
  items: [],
  loaded: false,
}

export const $savedVault = atom<SavedVaultState>(EMPTY_STATE)

let loadPromise: Promise<void> | null = null
let writeChain: Promise<void> = Promise.resolve()

function makeId(prefix: string): string {
  const bytes = new Uint8Array(8)
  globalThis.crypto.getRandomValues(bytes)
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${prefix}-${Date.now().toString(36)}-${hex}`
}

function parseVault(raw: string | null): { folders: SavedFolder[]; items: SavedItem[] } {
  if (!raw) return { folders: [], items: [] }
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedVaultV1>
    if (parsed.v !== 1 || !Array.isArray(parsed.items) || !Array.isArray(parsed.folders)) {
      return { folders: [], items: [] }
    }
    const folders = parsed.folders.filter(
      (f): f is SavedFolder =>
        Boolean(f) && typeof f.id === 'string' && typeof f.name === 'string' && typeof f.createdAtMs === 'number',
    )
    const items = parsed.items.filter(
      (item): item is SavedItem =>
        Boolean(item) &&
        typeof item.id === 'string' &&
        (item.kind === 'note' || item.kind === 'link' || item.kind === 'photo' || item.kind === 'asset'),
    )
    return { folders, items }
  } catch {
    return { folders: [], items: [] }
  }
}

function enqueuePersist(next: {
  readonly folders: readonly SavedFolder[]
  readonly items: readonly SavedItem[]
}): Promise<void> {
  const payload: PersistedVaultV1 = {
    folders: next.folders,
    items: next.items,
    v: 1,
  }
  const json = JSON.stringify(payload)
  writeChain = writeChain.catch(() => undefined).then(() => writeEncryptedSavedJson(json))
  return writeChain
}

/** Loads and decrypts the local Saved vault once. */
export function ensureSavedLoaded(): Promise<void> {
  if ($savedVault.get().loaded) return Promise.resolve()
  if (!loadPromise) {
    loadPromise = readEncryptedSavedJson()
      .then((raw) => {
        const { folders, items } = parseVault(raw)
        $savedVault.set({ failed: false, folders, items, loaded: true })
        void encryptPlainPhotos()
      })
      .catch(() => {
        // Closed, not empty: the screen says so and every write is refused.
        $savedVault.set({ failed: true, folders: [], items: [], loaded: true })
      })
      .finally(() => {
        loadPromise = null
      })
  }
  return loadPromise
}

/** Tries to open Saved again after it did not open: the person's «Try again», no restart needed. */
export function retrySavedLoad(): Promise<void> {
  if ($savedVault.get().failed) $savedVault.set(EMPTY_STATE)
  return ensureSavedLoaded()
}

let encryptingPhotos: Promise<void> | null = null

/**
 * Photos an older version kept as plain JPEG files are encrypted once the vault is open: a new encrypted file,
 * then the note points at it, then the plain file goes. One that fails stays plain and is tried at the next load.
 */
function encryptPlainPhotos(): Promise<void> {
  if (encryptingPhotos) return encryptingPhotos
  encryptingPhotos = (async () => {
    const plain = $savedVault
      .get()
      .items.filter((item): item is SavedPhotoItem => item.kind === 'photo' && isPlainSavedPhoto(item.localUri))
    for (const photo of plain) {
      try {
        const encrypted = await encryptPlainSavedPhoto(photo.localUri)
        if (!encrypted) continue
        await mutateVault((state) => ({
          folders: state.folders,
          items: state.items.map((item) =>
            item.id === photo.id && item.kind === 'photo' ? { ...item, localUri: encrypted } : item,
          ),
        }))
        deleteLocalSavedPhoto(photo.localUri)
      } catch (error) {
        console.warn('[saved] a photo stays as it is until the next start:', String(error))
      }
    }
  })().finally(() => {
    encryptingPhotos = null
  })
  return encryptingPhotos
}

/** Shortly after start: opens the vault so the plain photos of an older version are encrypted without a visit. */
export function encryptOldSavedPhotosSoon(): void {
  if (hasPlainSavedPhotos()) void ensureSavedLoaded()
}

export function useSavedVault(): SavedVaultState {
  const state = useStore($savedVault)
  useEffect(() => {
    if (!state.loaded) {
      void ensureSavedLoaded()
    }
  }, [state.loaded])
  return state
}

function mutateVault(
  updater: (current: { folders: readonly SavedFolder[]; items: readonly SavedItem[] }) => {
    folders: readonly SavedFolder[]
    items: readonly SavedItem[]
  },
): Promise<void> {
  const current = $savedVault.get()
  if (current.failed || !current.loaded) return Promise.reject(new SavedUnavailable())
  const updated = updater({ folders: current.folders, items: current.items })
  $savedVault.set({ ...updated, failed: false, loaded: true })
  return enqueuePersist(updated)
}

export async function addSavedFolder(name: string): Promise<SavedFolder | null> {
  await ensureSavedLoaded()
  const trimmed = name.trim()
  if (!trimmed) return null
  const existing = $savedVault.get().folders.find((f) => f.name.toLowerCase() === trimmed.toLowerCase())
  if (existing) return existing
  const created: SavedFolder = {
    createdAtMs: Date.now(),
    id: makeId('fld'),
    name: trimmed.slice(0, 36),
  }
  await mutateVault((state) => ({
    folders: [...state.folders, created],
    items: state.items,
  }))
  return created
}

export async function removeSavedFolder(folderId: string): Promise<void> {
  await ensureSavedLoaded()
  await mutateVault((state) => ({
    folders: state.folders.filter((f) => f.id !== folderId),
    items: state.items.map((item) => (item.folderId === folderId ? { ...item, folderId: null } : item)),
  }))
}

/** Detects whether single-line text without a separate title is an HTTP(S) link. */
export function extractStandaloneUrl(text: string): string | null {
  const trimmed = text.trim()
  return /^https?:\/\/\S+$/i.test(trimmed) ? trimmed : null
}

export async function saveTextEntry(params: {
  readonly id?: string
  readonly title: string
  readonly body: string
  readonly folderId: string | null
}): Promise<SavedItem | null> {
  await ensureSavedLoaded()
  const title = params.title.trim()
  const body = params.body.trim()
  if (!title && !body) return null
  const now = Date.now()

  if (params.id) {
    let updatedItem: SavedItem | null = null
    await mutateVault((state) => ({
      folders: state.folders,
      items: state.items.map((item) => {
        if (item.id !== params.id) return item
        if (item.kind === 'note') {
          updatedItem = { ...item, body, folderId: params.folderId, title, updatedAtMs: now }
          return updatedItem
        }
        if (item.kind === 'link') {
          updatedItem = { ...item, folderId: params.folderId, note: body, title: title || item.url, updatedAtMs: now }
          return updatedItem
        }
        if (item.kind === 'photo') {
          updatedItem = { ...item, caption: body || title, folderId: params.folderId, updatedAtMs: now }
          return updatedItem
        }
        updatedItem = { ...item, folderId: params.folderId, note: body, updatedAtMs: now }
        return updatedItem
      }),
    }))
    return updatedItem
  }

  const standaloneUrl = !title ? extractStandaloneUrl(body) : extractStandaloneUrl(title)
  const item: SavedItem =
    standaloneUrl && (!title || !body)
      ? {
          createdAtMs: now,
          folderId: params.folderId,
          id: makeId('lnk'),
          kind: 'link',
          note: title && body && standaloneUrl === title ? body : '',
          title: standaloneUrl.replace(/^https?:\/\/(www\.)?/i, '').slice(0, 60),
          updatedAtMs: now,
          url: standaloneUrl,
        }
      : {
          body,
          createdAtMs: now,
          folderId: params.folderId,
          id: makeId('nte'),
          kind: 'note',
          title,
          updatedAtMs: now,
        }

  await mutateVault((state) => ({
    folders: state.folders,
    items: [item, ...state.items],
  }))
  return item
}

export async function pickAndSavePhoto(params: {
  readonly caption?: string
  readonly folderId: string | null
}): Promise<SavedPhotoItem | null> {
  await ensureSavedLoaded()
  if ($savedVault.get().failed) throw new SavedUnavailable()
  // Throws when the photo could not be re-encoded on the phone: then nothing is saved.
  const localUri = await pickLocalSavedPhoto()
  if (!localUri) return null
  const now = Date.now()
  const item: SavedPhotoItem = {
    caption: (params.caption ?? '').trim(),
    createdAtMs: now,
    folderId: params.folderId,
    id: makeId('img'),
    kind: 'photo',
    localUri,
    updatedAtMs: now,
  }
  try {
    await mutateVault((state) => ({
      folders: state.folders,
      items: [item, ...state.items],
    }))
  } catch (error) {
    deleteLocalSavedPhoto(localUri)
    throw error
  }
  return item
}

export async function saveAssetCard(params: {
  readonly mint: string
  readonly coinId?: string | null
  readonly assetKind: 'coin' | 'token' | 'stock'
  readonly symbol: string
  readonly name: string
  readonly image?: string | null
  readonly priceAtSaveUsd: number | null
  readonly multiplierAtSave?: number | null
  readonly note?: string
  readonly folderId?: string | null
}): Promise<SavedAssetCardItem> {
  await ensureSavedLoaded()
  const now = Date.now()
  const cleanNote = (params.note ?? '').trim()
  const existing = $savedVault
    .get()
    .items.find((item): item is SavedAssetCardItem => item.kind === 'asset' && item.mint === params.mint)

  const saved: SavedAssetCardItem = existing
    ? {
        ...existing,
        folderId: params.folderId === undefined ? existing.folderId : params.folderId,
        image: params.image ?? existing.image,
        multiplierAtSave:
          params.multiplierAtSave !== undefined && params.multiplierAtSave !== null
            ? params.multiplierAtSave
            : existing.multiplierAtSave,
        name: params.name || existing.name,
        note: params.note !== undefined ? cleanNote : existing.note,
        priceAtSaveUsd: params.priceAtSaveUsd ?? existing.priceAtSaveUsd,
        symbol: params.symbol || existing.symbol,
        updatedAtMs: now,
      }
    : {
        assetKind: params.assetKind,
        coinId: params.coinId ?? null,
        createdAtMs: now,
        folderId: params.folderId ?? null,
        id: makeId('ast'),
        image: params.image ?? null,
        kind: 'asset',
        mint: params.mint,
        multiplierAtSave: params.multiplierAtSave ?? null,
        name: params.name,
        note: cleanNote,
        priceAtSaveUsd: params.priceAtSaveUsd,
        symbol: params.symbol,
        updatedAtMs: now,
      }

  await mutateVault((state) => ({
    folders: state.folders,
    items: [saved, ...state.items.filter((item) => item.id !== saved.id)],
  }))
  return saved
}

/** Resets the saved baseline price and/or Token-2022 multiplier for an asset to today's values. */
export async function resetSavedAssetBaseline(params: {
  readonly mint: string
  readonly priceUsd: number | null
  readonly multiplier: number | null
}): Promise<void> {
  await ensureSavedLoaded()
  const now = Date.now()
  await mutateVault((state) => ({
    folders: state.folders,
    items: state.items.map((item) =>
      item.kind === 'asset' && item.mint === params.mint
        ? {
            ...item,
            createdAtMs: now,
            multiplierAtSave: params.multiplier ?? item.multiplierAtSave,
            priceAtSaveUsd: params.priceUsd ?? item.priceAtSaveUsd,
            updatedAtMs: now,
          }
        : item,
    ),
  }))
}

export async function removeSavedItem(id: string): Promise<void> {
  await ensureSavedLoaded()
  const target = $savedVault.get().items.find((item) => item.id === id)
  if (target?.kind === 'photo') {
    deleteLocalSavedPhoto(target.localUri)
  }
  await mutateVault((state) => ({
    folders: state.folders,
    items: state.items.filter((item) => item.id !== id),
  }))
}

/** Percentage change between `priceAtSaveUsd` and `currentPriceUsd`; null when either is missing. */
export function savedAssetDeltaPercent(priceAtSaveUsd: number | null, currentPriceUsd: number | null): number | null {
  if (
    priceAtSaveUsd === null ||
    currentPriceUsd === null ||
    !Number.isFinite(priceAtSaveUsd) ||
    !Number.isFinite(currentPriceUsd) ||
    priceAtSaveUsd <= 0
  ) {
    return null
  }
  const delta = ((currentPriceUsd - priceAtSaveUsd) / priceAtSaveUsd) * 100
  return Number.isFinite(delta) ? delta : null
}

/** Filters saved items by folder view and case-insensitive search query on device. */
export function filterSavedItems(items: readonly SavedItem[], filter: SavedFolderFilter, query: string): SavedItem[] {
  const needle = query.trim().toLowerCase()
  return items.filter((item) => {
    const matchesFolder =
      filter === 'all'
        ? true
        : filter === 'inbox'
          ? item.folderId === null
          : filter === 'notes'
            ? item.kind === 'note' || item.kind === 'link' || item.kind === 'photo'
            : filter === 'assets'
              ? item.kind === 'asset'
              : item.folderId === filter.slice('folder:'.length)

    if (!matchesFolder) return false
    if (!needle) return true

    const haystack =
      item.kind === 'note'
        ? `${item.title}\n${item.body}`
        : item.kind === 'link'
          ? `${item.title}\n${item.url}\n${item.note}`
          : item.kind === 'photo'
            ? item.caption
            : `${item.symbol}\n${item.name}\n${item.note}`
    return haystack.toLowerCase().includes(needle)
  })
}

/**
 * Formats selected Saved items as clean Obsidian-compatible Markdown.
 * Never includes keys, tokens, or wallet addresses.
 */
export function exportSavedAsMarkdown(state: {
  readonly folders: readonly SavedFolder[]
  readonly items: readonly SavedItem[]
  readonly inboxLabel: string
}): string {
  const folderMap = new Map(state.folders.map((f) => [f.id, f.name]))
  const lines: string[] = ['# LUNKO · Saved', '']

  for (const item of state.items) {
    const folderName = item.folderId ? (folderMap.get(item.folderId) ?? state.inboxLabel) : state.inboxLabel
    const isoDate = new Date(item.createdAtMs).toISOString().slice(0, 10)
    if (item.kind === 'note') {
      lines.push(`## ${item.title || isoDate}`)
      lines.push(`_${folderName} · ${isoDate}_`)
      if (item.body) lines.push('', item.body)
      lines.push('')
    } else if (item.kind === 'link') {
      lines.push(`## [${item.title}](${item.url})`)
      lines.push(`_${folderName} · ${isoDate}_`)
      if (item.note) lines.push('', item.note)
      lines.push('')
    } else if (item.kind === 'asset') {
      lines.push(`## ${item.symbol} — ${item.name}`)
      lines.push(`_${folderName} · ${isoDate}_`)
      if (item.note) lines.push('', item.note)
      lines.push('')
    } else if (item.kind === 'photo') {
      lines.push(`## Photo (${isoDate})`)
      lines.push(`_${folderName} · ${isoDate}_`)
      if (item.caption) lines.push('', item.caption)
      lines.push('')
    }
  }

  return lines.join('\n').trim() + '\n'
}

export async function forgetSavedOnDevice(): Promise<void> {
  loadPromise = null
  $savedVault.set(EMPTY_STATE)
  forgetShownSavedPhotos()
  await forgetSavedStorage()
}

export { readRawSavedCiphertextForTest }
