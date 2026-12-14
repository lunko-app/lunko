// Local-only encrypted storage and photo attachments for "Saved":
// - A 256-bit key seed lives solely in the OS hardware-backed keystore (`expo-secure-store`,
//   `WHEN_UNLOCKED_THIS_DEVICE_ONLY`) and never leaves the phone. There is no other place for it:
//   when the keystore cannot hold the key, Saved does not open (it never falls back to a key in
//   memory that would vanish with the app and take the notes with it). Tests inject a key store.
// - Every write encrypts the entire vault JSON with WebCrypto `AES-256-GCM` and a fresh 96-bit IV,
//   storing only authenticated ciphertext (`v1:<ivHex>:<cipherHex>`) in `lunko-saved`. A stored vault
//   that does not decrypt is never treated as empty, so it is never overwritten.
// - Local photos are re-encoded on device (which drops their metadata), resized, and stored in
//   `Paths.document/saved-media` (untouched by cache clear, wiped on account deletion), encrypted with
//   the same key: each file is a fresh 96-bit IV followed by its AES-256-GCM ciphertext and tag. A photo
//   is decrypted into memory to be shown and never written back to disk in the clear. Photos kept by an
//   older version as plain JPEG files are encrypted in place on the first start after the update. When
//   re-encoding fails, the photo is not saved. The picker's copy and the re-encoder's file in the cache
//   folder go as soon as the photo is kept or dropped.

import { dropCacheFiles } from '@/adapters/cache/app-cache'
import { fromHex, toHex } from '@/features/account/util/ed25519'

const CIPHER_SEED_SLOT = 'saved.seed.v1'
const VAULT_SLOT = 'saved.vault.v1'
const SAVED_STORE_ID = 'lunko-saved'
const SAVED_MEDIA_DIR = 'saved-media'
/** An encrypted photo; files ending in `.jpg` are plain photos kept by an older version. */
const ENCRYPTED_PHOTO_SUFFIX = '.lks'
const PHOTO_IV_BYTES = 12
const MAX_PHOTO_WIDTH = 1440
const JPEG_QUALITY = 0.86

type SecureStoreModule = typeof import('expo-secure-store')
type PhoneStoreModule = typeof import('@/adapters/storage/phone-store')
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
    const { openPhoneStore } = require('@/adapters/storage/phone-store') as PhoneStoreModule
    cachedKv = openPhoneStore(SAVED_STORE_ID)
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

/** Encrypts bytes with AES-256-GCM into one blob: a fresh 96-bit IV, then the ciphertext and its tag. */
export async function encryptSavedBytes(plain: Uint8Array, seedHex: string): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('WebCrypto is unavailable for Saved encryption')
  const key = await importVaultKey(seedHex)
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(PHOTO_IV_BYTES))
  const input = new Uint8Array(plain.length)
  input.set(plain)
  const sealed = new Uint8Array(await subtle.encrypt({ iv, name: 'AES-GCM' }, key, input))
  const blob = new Uint8Array(iv.length + sealed.length)
  blob.set(iv, 0)
  blob.set(sealed, iv.length)
  return blob
}

/** Opens a blob made by `encryptSavedBytes`; null when it was changed or is not one. */
export async function decryptSavedBytes(blob: Uint8Array, seedHex: string): Promise<Uint8Array | null> {
  // The IV and at least the 16-byte tag.
  if (blob.length < PHOTO_IV_BYTES + 16) return null
  try {
    const subtle = globalThis.crypto?.subtle
    if (!subtle) return null
    const key = await importVaultKey(seedHex)
    const iv = blob.slice(0, PHOTO_IV_BYTES)
    const sealed = blob.slice(PHOTO_IV_BYTES)
    return new Uint8Array(await subtle.decrypt({ iv, name: 'AES-GCM' }, key, sealed))
  } catch {
    return null
  }
}

/** Base64 of bytes, in pieces so a large photo does not overflow the call stack. */
function toBase64(bytes: Uint8Array): string {
  let binary = ''
  const piece = 0x8000
  for (let at = 0; at < bytes.length; at += piece) {
    binary += String.fromCharCode(...bytes.subarray(at, at + piece))
  }
  return btoa(binary)
}

/** Plain photos of an older version are still in the photo folder (a quick look, no file is read). */
export function hasPlainSavedPhotos(): boolean {
  try {
    const fs = loadFileSystem()
    if (!fs?.Paths?.document) return false
    const dir = new fs.Directory(fs.Paths.document, SAVED_MEDIA_DIR)
    if (!dir.exists) return false
    return dir.list().some((entry) => entry.uri.endsWith('.jpg'))
  } catch {
    return false
  }
}

/** The photo kept as a plain JPEG by an older version. */
export function isPlainSavedPhoto(uri: string): boolean {
  return !uri.endsWith(ENCRYPTED_PHOTO_SUFFIX)
}

function newPhotoFile(fs: FileSystemModule) {
  const dir = new fs.Directory(fs.Paths.document, SAVED_MEDIA_DIR)
  dir.create({ idempotent: true })
  return new fs.File(dir, `saved-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ENCRYPTED_PHOTO_SUFFIX}`)
}

/**
 * A saved photo, ready to show: decrypted into memory as a data URI. A plain photo of an older version is shown
 * from its file. Null when the file is gone or does not open with the key on this phone.
 */
export async function readSavedPhoto(uri: string): Promise<string | null> {
  if (isPlainSavedPhoto(uri)) return uri
  const fs = loadFileSystem()
  if (!fs) return null
  const file = new fs.File(uri)
  if (!file.exists) return null
  const plain = await decryptSavedBytes(await file.bytes(), await loadOrCreateSeedHex())
  return plain ? `data:image/jpeg;base64,${toBase64(plain)}` : null
}

/**
 * Encrypts a plain photo of an older version into a new file. Returns the new file's uri, or null when there was
 * nothing to encrypt (the file is gone). The caller points the note at the new file first and then deletes the
 * plain one, so a stop half way never leaves a note without its photo.
 */
export async function encryptPlainSavedPhoto(uri: string): Promise<string | null> {
  const fs = loadFileSystem()
  if (!fs) return null
  const plainFile = new fs.File(uri)
  if (!plainFile.exists) return null
  const blob = await encryptSavedBytes(await plainFile.bytes(), await loadOrCreateSeedHex())
  const target = newPhotoFile(fs)
  await target.write(blob)
  return target.uri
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
 * Picks a photo, re-encodes it on the phone and keeps it encrypted in private app documents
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
    const blob = await encryptSavedBytes(await new fs.File(cleanUri).bytes(), await loadOrCreateSeedHex())
    const target = newPhotoFile(fs)
    await target.write(blob)
    return target.uri
  } finally {
    // The picker's copy may keep the photo's place and camera; the re-encoded one now lives in saved-media,
    // encrypted, so neither plain copy stays.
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
