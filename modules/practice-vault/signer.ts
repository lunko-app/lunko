import { getBase64Decoder, getBase64Encoder } from '@solana/kit'
import { requireOptionalNativeModule } from 'expo'

/** The public record of the practice vault key. The seed stays in the native module, wrapped by Android Keystore. */
export interface PqKeyRecord {
  v: 1
  alg: 'ML-DSA-44'
  /** The 1,312-byte public key, base64. */
  publicKey: string
  /** When the key was made on this phone, ISO 8601. */
  created: string
}

interface PqSignerNativeModule {
  createKey(): Promise<PqKeyRecord>
  sign(message: string): Promise<string>
  deleteKey(): Promise<void>
}

const native = requireOptionalNativeModule<PqSignerNativeModule>('PqSigner')

const VECTOR_PREFIX = [0x76, 0x65, 0x63, 0x74, 0x6f, 0x72, 0x3a] // "vector:"
export const VECTOR_MESSAGE_BYTES = 39
export const SIGNATURE_BYTES = 2420
export const PUBLIC_KEY_BYTES = 1312

/** The only message the key signs: "vector:" and a 32-byte digest. */
export function isVectorMessage(message: Uint8Array): boolean {
  return message.length === VECTOR_MESSAGE_BYTES && VECTOR_PREFIX.every((b, i) => message[i] === b)
}

export function isAvailable(): boolean {
  return native !== null
}

function module(): PqSignerNativeModule {
  if (!native) throw new Error('The practice vault signer is not in this build')
  return native
}

/** Makes the key on this phone; fails if one exists. */
export function createKey(): Promise<PqKeyRecord> {
  return module().createKey()
}

/** Signs a Vector message with the phone's key; anything else is refused before it reaches the key. */
export async function sign(message: Uint8Array): Promise<Uint8Array> {
  if (!isVectorMessage(message)) throw new Error('Only a Vector message is signed')
  const signature = new Uint8Array(getBase64Encoder().encode(await module().sign(getBase64Decoder().decode(message))))
  if (signature.length !== SIGNATURE_BYTES) throw new Error('Unexpected signature length')
  return signature
}

/** Removes the key from this phone. A vault that needs it can no longer pay out. */
export function deleteKey(): Promise<void> {
  return module().deleteKey()
}

/** The native module's answer when this phone already holds a key. */
export function isKeyExistsError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'ERR_PQ_KEY_EXISTS'
}

export function publicKeyBytes(record: PqKeyRecord): Uint8Array {
  const bytes = new Uint8Array(getBase64Encoder().encode(record.publicKey))
  if (bytes.length !== PUBLIC_KEY_BYTES) throw new Error('Unexpected public key length')
  return bytes
}
