import * as SecureStore from 'expo-secure-store'

import { assertNotWiping } from '@/features/account/data-access/wipe-guard'

import {
  fromHex,
  generateKeyMaterial,
  importSigningKey,
  keyMaterialFromSeed,
  signText,
  toHex,
} from '@/features/account/util/ed25519'

// The device key: an Ed25519 key that this phone creates for itself and signs in to Lunko Edge
// with. It is not a wallet key and can never move money. Its seed stays in the secure store
// (encrypted with an Android Keystore key; on iPhone, readable on this device only). The person
// sees the same seed as the recovery key (util/recovery-code.ts), shown on a protected screen and
// typed back on a new phone; the app never sends it over the network. Edge stores only a hash of
// the public key.

const STORE_KEY = 'account.device-key'
const STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
}

export interface DeviceKey {
  /** The public key as 64 lowercase hex characters, the form Lunko Edge reads. */
  readonly publicKeyHex: string
  /** Signs `text` as UTF-8; the signature as 128 lowercase hex characters. */
  sign(text: string): Promise<string>
}

interface SavedKey {
  seed: string
  publicKey: string
  /** The @name Edge answered for this key; absent while the key has none (or before 1.1.1). */
  handle?: string
}

function parseSaved(value: string | null): SavedKey | null {
  if (!value) return null
  try {
    const saved = JSON.parse(value) as Partial<SavedKey>
    if (typeof saved.seed !== 'string' || !/^[0-9a-f]{64}$/.test(saved.seed)) return null
    if (typeof saved.publicKey !== 'string' || !/^[0-9a-f]{64}$/.test(saved.publicKey)) return null
    const handle = typeof saved.handle === 'string' && saved.handle ? { handle: saved.handle } : {}
    return { publicKey: saved.publicKey, seed: saved.seed, ...handle }
  } catch {
    return null
  }
}

function webCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('This phone cannot create the device key: WebCrypto is missing.')
  return subtle
}

async function readSaved(): Promise<SavedKey | null> {
  return parseSaved(await SecureStore.getItemAsync(STORE_KEY, STORE_OPTIONS))
}

async function writeSaved(saved: SavedKey): Promise<void> {
  await SecureStore.setItemAsync(STORE_KEY, JSON.stringify({ v: 1, ...saved }), STORE_OPTIONS)
}

/** A signer over `seed`, kept in memory: the seed becomes a key that cannot be exported again. */
async function signerOf(subtle: SubtleCrypto, seed: Uint8Array, publicKeyHex: string): Promise<DeviceKey> {
  const signingKey = await importSigningKey(subtle, seed)
  return { publicKeyHex, sign: async (text) => toHex(await signText(subtle, signingKey, text)) }
}

async function openDeviceKey(): Promise<DeviceKey> {
  const subtle = webCrypto()
  let saved = await readSaved()
  if (!saved) {
    // A wipe of the phone is running: a key made now would outlive it.
    assertNotWiping()
    const material = await generateKeyMaterial(subtle)
    saved = { publicKey: toHex(material.publicKey), seed: toHex(material.seed) }
    await writeSaved(saved)
  }
  return signerOf(subtle, fromHex(saved.seed), saved.publicKey)
}

let opening: Promise<DeviceKey> | null = null

/** This phone's device key, created on first use. Every caller shares one key. */
export function loadDeviceKey(): Promise<DeviceKey> {
  if (!opening) {
    opening = openDeviceKey().catch((error: unknown) => {
      opening = null
      throw error
    })
  }
  return opening
}

/** What this phone holds now, without creating a key: its seed, and the @name Edge gave it, if any. */
export async function peekDeviceKey(): Promise<{
  seed: Uint8Array
  publicKeyHex: string
  handle: string | null
} | null> {
  const saved = await readSaved()
  return saved ? { handle: saved.handle ?? null, publicKeyHex: saved.publicKey, seed: fromHex(saved.seed) } : null
}

/** Edge answered `handle` for the key with this public key: the phone remembers that the key has a name. */
export async function rememberDeviceKeyName(publicKeyHex: string, handle: string): Promise<void> {
  const saved = await readSaved()
  if (!saved || saved.publicKey !== publicKeyHex || saved.handle === handle) return
  await writeSaved({ ...saved, handle })
}

/** A key over a typed-back seed, held in memory until Edge has said that it owns the name. */
export async function deviceKeyFromSeed(seed: Uint8Array): Promise<DeviceKey> {
  const subtle = webCrypto()
  const material = await keyMaterialFromSeed(subtle, seed)
  return signerOf(subtle, material.seed, toHex(material.publicKey))
}

/**
 * The recovery key brought this account back: its seed becomes this phone's device key, with the
 * @name Edge answered for it. Never over a key that has a name of its own (recovery-key.ts checks first).
 */
export async function adoptDeviceKey(seed: Uint8Array, handle: string): Promise<void> {
  const subtle = webCrypto()
  const material = await keyMaterialFromSeed(subtle, seed)
  await writeSaved({ handle, publicKey: toHex(material.publicKey), seed: toHex(material.seed) })
  opening = null
}

/** Account deletion: the device key leaves the secure store; a new account makes a new one. */
export async function forgetDeviceKey(): Promise<void> {
  opening = null
  await SecureStore.deleteItemAsync(STORE_KEY, STORE_OPTIONS)
}
