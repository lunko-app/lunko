// Local-only encrypted storage and photo attachments for "Saved":
// - A 256-bit key seed lives solely in the OS hardware-backed keystore (`expo-secure-store`,
//   `WHEN_UNLOCKED_THIS_DEVICE_ONLY`) and never leaves the phone. There is no other place for it:
//   when the keystore cannot hold the key, Saved does not open (it never falls back to a key in
//   memory that would vanish with the app and take the notes with it). Tests inject a key store.
// - Every write encrypts the entire vault JSON with WebCrypto `AES-256-GCM` and a fresh 96-bit IV,
//   storing only authenticated ciphertext (`v1:<ivHex>:<cipherHex>`) in `lunko-saved`. A stored vault
//   that does not decrypt is never treated as empty, so it is never overwritten.
// - Local photos are re-encoded on device (which drops their metadata), resized, and stored in
//   `Paths.document/saved-media` (untouched by cache clear, wiped on account deletion). They are not
//   encrypted. When re-encoding fails, the photo is not saved. The picker's copy and the re-encoder's
//   file in the cache folder go as soon as the photo is kept or dropped.

import { dropCacheFiles } from '@/adapters/cache/app-cache'
import { fromHex, toHex } from '@/features/account/util/ed25519'

const CIPHER_SEED_SLOT = 'saved.seed.v1'
const VAULT_SLOT = 'saved.vault.v1'
const SAVED_STORE_ID = 'lunko-saved'
const SAVED_MEDIA_DIR = 'saved-media'
const MAX_PHOTO_WIDTH = 1440
const JPEG_QUALITY = 0.86

type SecureStoreModule = typeof import('expo-secure-store')
type MmkvModule = typeof import('react-native-mmkv')
type FileSystemModule = typeof import('expo-file-system')
type ImageManipulatorModule = typeof import('expo-image-manipulator')
type ImagePickerModule = typeof import('expo-image-picker')

interface KeyValueLike {
  getString?(slot: string): string | undefined
  set?(slot: string, value: string): void
  remove?(slot: string): void
  clearAll?(): void
}

/** Where the vault key lives. The app uses the OS keystore; tests inject their own. */
export interface SavedKeyStore {
  read(): Promise<string | null>
  write(value: string): Promise<void>
  remove(): Promise<void>
}

/** The keystore could not give or keep the vault key: Saved stays closed. */
export class SavedKeyUnavailable extends Error {
  constructor(cause?: unknown) {
    super('The Saved key is unavailable on this phone.', { cause })
    this.name = 'SavedKeyUnavailable'
  }
}

/** A stored vault did not decrypt with the key on this phone. It is left as it is. */
export class SavedVaultUnreadable extends Error {
  constructor() {
    super('The stored Saved vault does not open with the key on this phone.')
    this.name = 'SavedVaultUnreadable'
  }
}

/** A picked photo could not be re-encoded on the phone, so it was not saved. */
export class SavedPhotoNotCleaned extends Error {
  constructor(cause?: unknown) {
    super('The photo could not be re-encoded on this phone.', { cause })
    this.name = 'SavedPhotoNotCleaned'
  }
}

const SEED_PATTERN = /^[0-9a-f]{64}$/
const memoryFallback = new Map<string, string>()
/** The key read back from the key store, kept only while the app runs. */
let cachedSeedHex: string | null = null
let injectedKeyStore: SavedKeyStore | null = null
let cachedKv: KeyValueLike | null = null

/** Replaces the OS keystore (tests only); `null` returns to the keystore. */
export function setSavedKeyStore(store: SavedKeyStore | null): void {
  injectedKeyStore = store
  cachedSeedHex = null
}

function loadSecureStore(): SecureStoreModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-secure-store') as SecureStoreModule
  } catch {
    return null
  }
}

function getKv(): KeyValueLike {
  if (cachedKv) return cachedKv
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { createMMKV } = require('react-native-mmkv') as MmkvModule
    cachedKv = createMMKV({ id: SAVED_STORE_ID })
    return cachedKv
  } catch {
    cachedKv = {
      clearAll: () => memoryFallback.clear(),
      getString: (slot) => memoryFallback.get(slot),
      remove: (slot) => {
        memoryFallback.delete(slot)
      },
      set: (slot, value) => {
        memoryFallback.set(slot, value)
      },
    }
    return cachedKv
  }
}

function loadFileSystem(): FileSystemModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-file-system') as FileSystemModule
  } catch {
    return null
  }
}

function osKeyStore(): SavedKeyStore | null {
  const secure = loadSecureStore()
  if (!secure?.getItemAsync || !secure?.setItemAsync || !secure?.deleteItemAsync) return null
  const options = { keychainAccessible: secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
  return {
    read: async () => (await secure.getItemAsync(CIPHER_SEED_SLOT, options)) ?? null,
    remove: () => secure.deleteItemAsync(CIPHER_SEED_SLOT, options),
    write: (value) => secure.setItemAsync(CIPHER_SEED_SLOT, value, options),
  }
}

function keyStore(): SavedKeyStore | null {
  return injectedKeyStore ?? osKeyStore()
}

/**
 * The vault key from the key store, created there on first use and read back before it is used.
 * Throws `SavedKeyUnavailable` when the store is missing, fails, or does not keep the key.
 */
async function loadOrCreateSeedHex(): Promise<string> {
  if (cachedSeedHex && SEED_PATTERN.test(cachedSeedHex)) return cachedSeedHex
  const store = keyStore()
  if (!store) throw new SavedKeyUnavailable()
  try {
    const existing = await store.read()
    if (existing && SEED_PATTERN.test(existing)) {
      cachedSeedHex = existing
      return existing
    }
    const bytes = new Uint8Array(32)
    globalThis.crypto.getRandomValues(bytes)
    const created = toHex(bytes)
    await store.write(created)
    const verified = await store.read()
    if (verified !== created) throw new Error('The key store did not keep the key.')
    cachedSeedHex = verified
    return verified
  } catch (error) {
    throw error instanceof SavedKeyUnavailable ? error : new SavedKeyUnavailable(error)
  }
}

async function importVaultKey(seedHex: string): Promise<CryptoKey> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('WebCrypto is unavailable for Saved vault encryption')
  const raw = new Uint8Array(32)
  raw.set(fromHex(seedHex))
  return subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'])
}

/** Encrypts UTF-8 plaintext with AES-256-GCM into `v1:<24-hex-iv>:<cipher-and-tag-hex>`. */
export async function encryptSavedPayload(plaintext: string, seedHex: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('WebCrypto is unavailable for Saved vault encryption')
  const key = await importVaultKey(seedHex)
  const iv = new Uint8Array(12)
  globalThis.crypto.getRandomValues(iv)
  const encoded = new TextEncoder().encode(plaintext)
  const encrypted = new Uint8Array(await subtle.encrypt({ iv, name: 'AES-GCM' }, key, encoded))
  return `v1:${toHex(iv)}:${toHex(encrypted)}`
}

/** Decrypts an AES-256-GCM envelope produced by `encryptSavedPayload`; returns null if tampered or invalid. */
export async function decryptSavedPayload(envelope: string, seedHex: string): Promise<string | null> {
  if (!envelope.startsWith('v1:')) return null
  const parts = envelope.split(':')
  if (parts.length !== 3) return null
  const [, ivHex = '', cipherHex = ''] = parts
  if (!/^[0-9a-f]{24}$/.test(ivHex) || cipherHex.length < 32 || !/^(?:[0-9a-f]{2})+$/.test(cipherHex)) {
    return null
  }
  try {
    const subtle = globalThis.crypto?.subtle
    if (!subtle) return null
    const key = await importVaultKey(seedHex)
    const iv = new Uint8Array(12)
    iv.set(fromHex(ivHex))
    const cipherBytes = new Uint8Array(cipherHex.length / 2)
    cipherBytes.set(fromHex(cipherHex))
    const decrypted = await subtle.decrypt({ iv, name: 'AES-GCM' }, key, cipherBytes)
    return new TextDecoder().decode(decrypted)
  } catch {
    return null
  }
}

/**
 * Reads and decrypts the Saved vault JSON from local storage; null only when nothing is stored.
 * Throws `SavedKeyUnavailable` without a key and `SavedVaultUnreadable` when the stored vault does
 * not decrypt, so the caller never mistakes a closed vault for an empty one.
 */
export async function readEncryptedSavedJson(): Promise<string | null> {
  const seedHex = await loadOrCreateSeedHex()
  const envelope = getKv().getString?.(VAULT_SLOT)
  if (!envelope) return null
  const plaintext = await decryptSavedPayload(envelope, seedHex)
  if (plaintext === null) throw new SavedVaultUnreadable()
  return plaintext
}

/** Encrypts and persists the Saved vault JSON strictly on device. */
export async function writeEncryptedSavedJson(json: string): Promise<void> {
  const seedHex = await loadOrCreateSeedHex()
  const envelope = await encryptSavedPayload(json, seedHex)
  getKv().set?.(VAULT_SLOT, envelope)
}

/** Raw stored ciphertext envelope, exposed for audit tests verifying zero plaintext at rest. */
export function readRawSavedCiphertextForTest(): string | undefined {
  return getKv().getString?.(VAULT_SLOT)
}

/** Re-encodes the photo as JPEG on the phone (dropping its metadata) and caps its width. Throws on failure. */
async function resizePhotoLocally(uri: string, width: number): Promise<string> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ImageManipulator, SaveFormat } = require('expo-image-manipulator') as ImageManipulatorModule
    const context = ImageManipulator.manipulate(uri)
    if (width > MAX_PHOTO_WIDTH) {
      context.resize({ width: MAX_PHOTO_WIDTH })
    }
    const rendered = await context.renderAsync()
    try {
      const saved = await rendered.saveAsync({
        compress: JPEG_QUALITY,
        format: SaveFormat.JPEG,
      })
      return saved.uri
    } finally {
      rendered.release()
      context.release()
    }
  } catch (error) {
    // Never keep the original: it may still carry its location and camera details.
    throw new SavedPhotoNotCleaned(error)
  }
}

/**
 * Picks a photo, re-encodes it on the phone and copies it into private app documents
 * (`saved-media`). Null when the person picked nothing; throws when the photo could not be
 * re-encoded or stored, and then nothing is saved.
 */
export async function pickLocalSavedPhoto(): Promise<string | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ImagePicker = require('expo-image-picker') as ImagePickerModule
  const fs = loadFileSystem()
  if (!fs?.Paths?.document) throw new SavedPhotoNotCleaned()

  const picked = await ImagePicker.launchImageLibraryAsync({
    allowsEditing: false,
    exif: false,
    mediaTypes: ['images'],
    quality: JPEG_QUALITY,
    selectionLimit: 1,
  })
  if (picked.canceled || picked.assets.length === 0) return null

  const asset = picked.assets[0]
  if (!asset) return null
  let cleanUri: string | null = null
  try {
    cleanUri = await resizePhotoLocally(asset.uri, asset.width)
    const dir = new fs.Directory(fs.Paths.document, SAVED_MEDIA_DIR)
    dir.create({ idempotent: true })
    const target = new fs.File(dir, `saved-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`)
    await new fs.File(cleanUri).copy(target)
    return target.uri
  } finally {
    // The picker's copy may keep the photo's place and camera; the re-encoded one now lives in saved-media.
    dropCacheFiles(asset.uri, cleanUri)
  }
}

/** Deletes a single saved local photo file when its note is removed. */
export function deleteLocalSavedPhoto(uri: string): void {
  try {
    const fs = loadFileSystem()
    if (!fs) return
    const file = new fs.File(uri)
    if (file.exists) file.delete()
  } catch {
    // Best-effort local file cleanup.
  }
}

/** Account deletion: wipes ciphertext, media directory, and hardware-keystore AES key. */
export async function forgetSavedStorage(): Promise<void> {
  getKv().remove?.(VAULT_SLOT)
  getKv().clearAll?.()
  memoryFallback.clear()
  cachedSeedHex = null

  try {
    const fs = loadFileSystem()
    if (fs?.Paths?.document) {
      const dir = new fs.Directory(fs.Paths.document, SAVED_MEDIA_DIR)
      if (dir.exists) dir.delete()
    }
  } catch {
    // Best-effort directory cleanup.
  }

  const store = keyStore()
  if (store) {
    try {
      await store.remove()
    } catch {
      // The key may already be gone.
    }
  }
}
