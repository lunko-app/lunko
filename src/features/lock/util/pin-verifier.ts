// The PIN check. The phone keeps two tags under one salt: one for the PIN and one for the duress PIN
// (a random tag while no duress PIN is set, so the files never tell whether one exists). Each try derives
// once with scrypt and compares the result with both tags in constant time, so a try takes the same time
// whichever PIN it was. The derivation itself comes from the platform's crypto library, never from here.

export const TAG_BYTES = 32
export const SALT_BYTES = 16

/** scrypt cost: one try takes 0.1–0.3 s on the phones we ship to. */
export const SCRYPT_PARAMS = Object.freeze({ N: 2 ** 14, maxmem: 64 * 1024 * 1024, p: 1, r: 8 })

/** Derives the tag of a PIN under a salt (scrypt on the phone, Node's scrypt in tests). */
export type DeriveTag = (pin: string, salt: Uint8Array) => Promise<Uint8Array>

export interface StoredTags {
  salt: Uint8Array
  pin: Uint8Array
  duress: Uint8Array
}

export type PinMatch = 'pin' | 'duress' | 'wrong'

/** Compares two byte strings in time that depends only on their length. */
export function sameBytesConstantTime(left: Uint8Array, right: Uint8Array): boolean {
  let difference = left.length ^ right.length
  const length = Math.max(left.length, right.length)
  for (let index = 0; index < length; index += 1) {
    difference |= (left[index] ?? 0) ^ (right[index] ?? 0)
  }
  return difference === 0
}

/**
 * Which PIN this was. Both comparisons always run. When the derivation matches both tags (a write between
 * the two tags was cut off), the PIN wins: the duress tag is always rewritten before the PIN tag.
 */
export async function matchPin(pin: string, tags: StoredTags, derive: DeriveTag): Promise<PinMatch> {
  const tag = await derive(pin, tags.salt)
  const isPin = sameBytesConstantTime(tag, tags.pin)
  const isDuress = sameBytesConstantTime(tag, tags.duress)
  if (isPin) return 'pin'
  return isDuress ? 'duress' : 'wrong'
}
