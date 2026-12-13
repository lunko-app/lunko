// Ed25519 device keys through WebCrypto: react-native-quick-crypto on the phone, Node in tests.
// The phone keeps the 32-byte seed and the public key; each time the app starts, the seed becomes
// a signing key that cannot be exported again.

/** Start of an Ed25519 PKCS#8 private key (RFC 8410) up to the seed: OCTET STRING in OCTET STRING. */
const PKCS8_PREFIX = Uint8Array.from([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20,
])
/** The tag and length bytes right before the seed, in the short and the long PKCS#8 form. */
const SEED_MARKER = [0x04, 0x22, 0x04, 0x20]
const ED25519 = { name: 'Ed25519' } as const

export interface DeviceKeyMaterial {
  seed: Uint8Array
  publicKey: Uint8Array
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function fromHex(hex: string): Uint8Array {
  if (!/^(?:[0-9a-f]{2})*$/.test(hex)) throw new Error('Expected lowercase hexadecimal')
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

/** The 32-byte seed inside a PKCS#8 export, with or without the optional public key after it. */
export function seedFromPkcs8(pkcs8: Uint8Array): Uint8Array {
  for (let start = 0; start + SEED_MARKER.length + 32 <= pkcs8.length; start += 1) {
    if (SEED_MARKER.every((byte, offset) => pkcs8[start + offset] === byte)) {
      return pkcs8.slice(start + SEED_MARKER.length, start + SEED_MARKER.length + 32)
    }
  }
  throw new Error('Unexpected Ed25519 private key encoding')
}

export function pkcs8FromSeed(seed: Uint8Array): Uint8Array<ArrayBuffer> {
  if (seed.length !== 32) throw new Error('An Ed25519 seed is 32 bytes')
  const pkcs8 = new Uint8Array(PKCS8_PREFIX.length + seed.length)
  pkcs8.set(PKCS8_PREFIX)
  pkcs8.set(seed, PKCS8_PREFIX.length)
  return pkcs8
}

export function importSigningKey(subtle: SubtleCrypto, seed: Uint8Array): Promise<CryptoKey> {
  return subtle.importKey('pkcs8', pkcs8FromSeed(seed), ED25519, false, ['sign'])
}

export async function signText(subtle: SubtleCrypto, key: CryptoKey, text: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await subtle.sign(ED25519, key, new TextEncoder().encode(text)))
}

/** The seed signs a probe that the public key must verify: a seed and a public key that do not belong together. */
async function assertPair(subtle: SubtleCrypto, seed: Uint8Array, publicKey: Uint8Array): Promise<void> {
  const probe = 'LUNKO device key probe'
  const signature = await signText(subtle, await importSigningKey(subtle, seed), probe)
  const verifier = await subtle.importKey('raw', Uint8Array.from(publicKey), ED25519, false, ['verify'])
  if (
    publicKey.length !== 32 ||
    !(await subtle.verify(ED25519, verifier, signature, new TextEncoder().encode(probe)))
  ) {
    throw new Error('The device key failed its own check')
  }
}

/**
 * A new key pair. Before it is returned, the seed signs a probe that the public key must verify,
 * so a seed and a public key that do not belong together are never saved.
 */
export async function generateKeyMaterial(subtle: SubtleCrypto): Promise<DeviceKeyMaterial> {
  const pair = (await subtle.generateKey(ED25519, true, ['sign', 'verify'])) as CryptoKeyPair
  const seed = seedFromPkcs8(new Uint8Array(await subtle.exportKey('pkcs8', pair.privateKey)))
  const publicKey = new Uint8Array(await subtle.exportKey('raw', pair.publicKey))
  await assertPair(subtle, seed, publicKey)
  return { publicKey, seed }
}

/** Base64url without padding (a JWK's `x`) to bytes. */
function fromBase64Url(text: string): Uint8Array {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/')
  const binary = atob(base64 + '='.repeat((4 - (base64.length % 4)) % 4))
  return Uint8Array.from(binary, (character) => character.charCodeAt(0))
}

/**
 * The key pair of a known seed (a recovery key typed back): the public key comes from the private
 * key's JWK, and the same probe as for a new key proves that the two belong together.
 */
export async function keyMaterialFromSeed(subtle: SubtleCrypto, seed: Uint8Array): Promise<DeviceKeyMaterial> {
  const privateKey = await subtle.importKey('pkcs8', pkcs8FromSeed(seed), ED25519, true, ['sign'])
  const jwk = await subtle.exportKey('jwk', privateKey)
  if (typeof jwk.x !== 'string') throw new Error('Unexpected Ed25519 key export')
  const publicKey = fromBase64Url(jwk.x)
  await assertPair(subtle, seed, publicKey)
  return { publicKey, seed: Uint8Array.from(seed) }
}
