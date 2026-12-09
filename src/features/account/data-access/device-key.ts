import * as SecureStore from 'expo-secure-store'

import { fromHex, generateKeyMaterial, importSigningKey, signText, toHex } from '@/features/account/util/ed25519'

// The device key: an Ed25519 key that this phone creates for itself and signs in to Lunko Edge
// with. It is not a wallet key and can never move money. Its seed stays in the secure store
// (encrypted with an Android Keystore key; on iPhone, readable on this device only) and never
// leaves the phone. Edge stores only a hash of the public key.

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
}

function parseSaved(value: string | null): SavedKey | null {
  if (!value) return null
  try {
    const saved = JSON.parse(value) as Partial<SavedKey>
    if (typeof saved.seed !== 'string' || !/^[0-9a-f]{64}$/.test(saved.seed)) return null
    if (typeof saved.publicKey !== 'string' || !/^[0-9a-f]{64}$/.test(saved.publicKey)) return null
    return { publicKey: saved.publicKey, seed: saved.seed }
  } catch {
    return null
  }
}

async function openDeviceKey(): Promise<DeviceKey> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('This phone cannot create the device key: WebCrypto is missing.')

  let saved = parseSaved(await SecureStore.getItemAsync(STORE_KEY, STORE_OPTIONS))
  if (!saved) {
    const material = await generateKeyMaterial(subtle)
    saved = { publicKey: toHex(material.publicKey), seed: toHex(material.seed) }
    await SecureStore.setItemAsync(STORE_KEY, JSON.stringify({ v: 1, ...saved }), STORE_OPTIONS)
  }

  const signingKey = await importSigningKey(subtle, fromHex(saved.seed))
  return {
    publicKeyHex: saved.publicKey,
    sign: async (text) => toHex(await signText(subtle, signingKey, text)),
  }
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

/** Account deletion: the device key leaves the secure store; a new account makes a new one. */
export async function forgetDeviceKey(): Promise<void> {
  opening = null
  await SecureStore.deleteItemAsync(STORE_KEY, STORE_OPTIONS)
}
