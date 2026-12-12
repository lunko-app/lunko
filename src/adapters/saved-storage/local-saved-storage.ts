// Local-only encrypted storage and photo attachments for «Збережене» / "Saved" (DECISIONS P-09,
// P-11 (3), C-53, C-61, C-64, C-80; T-137):
// - A 256-bit key seed lives solely in the OS hardware-backed keystore (`expo-secure-store`,
//   `WHEN_UNLOCKED_THIS_DEVICE_ONLY`) and never leaves the phone.
// - Every write encrypts the entire vault JSON with WebCrypto `AES-256-GCM` and a fresh 96-bit IV,
//   storing only authenticated ciphertext (`v1:<ivHex>:<cipherHex>`) in `lunko-saved`.
// - Local photos are stripped of EXIF, resized on device, and stored in `Paths.document/saved-media`
//   (untouched by cache clear, wiped on account deletion).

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

const memoryFallback = new Map<string, string>()
let memorySeedHex: string | null = null
let cachedKv: KeyValueLike | null = null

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

async function loadOrCreateSeedHex(): Promise<string> {
  if (memorySeedHex && /^[0-9a-f]{64}$/.test(memorySeedHex)) return memorySeedHex
  const secure = loadSecureStore()
  if (secure?.getItemAsync && secure?.setItemAsync) {
    try {
      const options = { keychainAccessible: secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY }
      const existing = await secure.getItemAsync(CIPHER_SEED_SLOT, options)
      if (existing && /^[0-9a-f]{64}$/.test(existing)) {
        memorySeedHex = existing
        return existing
      }
      const bytes = new Uint8Array(32)
      globalThis.crypto.getRandomValues(bytes)
      const created = toHex(bytes)
      await secure.setItemAsync(CIPHER_SEED_SLOT, created, options)
      const verified = await secure.getItemAsync(CIPHER_SEED_SLOT, options)
      memorySeedHex = verified && /^[0-9a-f]{64}$/.test(verified) ? verified : created
      return memorySeedHex
    } catch {
      // Headless test fallback when native SecureStore bridge is absent.
    }
  }
  const bytes = new Uint8Array(32)
  globalThis.crypto.getRandomValues(bytes)
  memorySeedHex = toHex(bytes)
  return memorySeedHex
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

/** Reads and decrypts the Saved vault JSON from local storage; returns null if empty. */
export async function readEncryptedSavedJson(): Promise<string | null> {
  const envelope = getKv().getString?.(VAULT_SLOT)
  if (!envelope) return null
  const seedHex = await loadOrCreateSeedHex()
  return decryptSavedPayload(envelope, seedHex)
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
  } catch {
    return uri
  }
}

/** Picks a photo with EXIF stripped and copies it into private app documents (`saved-media`). */
export async function pickLocalSavedPhoto(): Promise<string | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ImagePicker = require('expo-image-picker') as ImagePickerModule
  const fs = loadFileSystem()
  if (!fs?.Paths?.document) return null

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
  const cleanUri = await resizePhotoLocally(asset.uri, asset.width)
  const dir = new fs.Directory(fs.Paths.document, SAVED_MEDIA_DIR)
  dir.create({ idempotent: true })
  const target = new fs.File(dir, `saved-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`)
  await new fs.File(cleanUri).copy(target)
  return target.uri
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
  memorySeedHex = null

  try {
    const fs = loadFileSystem()
    if (fs?.Paths?.document) {
      const dir = new fs.Directory(fs.Paths.document, SAVED_MEDIA_DIR)
      if (dir.exists) dir.delete()
    }
  } catch {
    // Best-effort directory cleanup.
  }

  const secure = loadSecureStore()
  if (secure?.deleteItemAsync) {
    try {
      await secure.deleteItemAsync(CIPHER_SEED_SLOT, {
        keychainAccessible: secure.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
      })
    } catch {
      // Headless test fallback.
    }
  }
}
