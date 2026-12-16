import { sha256 } from '@noble/hashes/sha2.js'

import {
  decodeRecoveryCode,
  groupRecoveryCode,
  normalizeRecoveryCode,
  RECOVERY_ALPHABET,
  RECOVERY_CODE_LENGTH,
  type RecoveryCodeProblem,
} from '@/features/account/util/recovery-code'

// The recovery key from 1.3.0 as the person sees it: 16 random bytes and a 12-bit checksum, 140 bits in
// 28 characters of Crockford's base32 (no I, L, O or U), seven groups of four. The key is no longer the
// seed of a device key: HKDF turns it into the keys it guards (util/recovery-keys.ts), so 128 bits are
// enough. The checksum is the first 12 bits of SHA-256("LUNKO recovery v2" ‖ key) and catches a typo on
// the phone, before anything is asked of the network. The code of 1.1.1–1.2.0 has 56 characters
// (util/recovery-code.ts): the length alone tells the two apart, and typing either is forgiving in the
// same way. The format is for good: a code written down today opens the account in every later version.

export const RECOVERY_KEY_BYTES = 16
const CHECKSUM_BITS = 12
/** 128 bits of key and 12 of checksum: 28 characters of five bits, no padding. */
export const RECOVERY_KEY_CODE_LENGTH = (RECOVERY_KEY_BYTES * 8 + CHECKSUM_BITS) / 5
/** Seven groups of four characters. */
export const RECOVERY_KEY_GROUPS = RECOVERY_KEY_CODE_LENGTH / 4

const PREFIX = new TextEncoder().encode('LUNKO recovery v2')

function checksumOf(key: Uint8Array): number {
  const input = new Uint8Array(PREFIX.length + key.length)
  input.set(PREFIX)
  input.set(key, PREFIX.length)
  const digest = sha256(input)
  return (digest[0]! << 4) | (digest[1]! >> 4)
}

/** A new recovery key: 16 bytes from the system's random source. */
export function newRecoveryKey(): Uint8Array {
  return globalThis.crypto.getRandomValues(new Uint8Array(RECOVERY_KEY_BYTES))
}

/** The 28 characters of `key`, without separators. */
export function recoveryKeyCharacters(key: Uint8Array): string {
  if (key.length !== RECOVERY_KEY_BYTES) throw new Error('A recovery key is 16 bytes')
  let value = 0n
  for (const byte of key) value = (value << 8n) | BigInt(byte)
  value = (value << BigInt(CHECKSUM_BITS)) | BigInt(checksumOf(key))
  let characters = ''
  for (let index = 0; index < RECOVERY_KEY_CODE_LENGTH; index += 1) {
    characters = RECOVERY_ALPHABET[Number(value & 31n)]! + characters
    value >>= 5n
  }
  return characters
}

/** The code of `key` as the person reads it: seven groups of four, separated by spaces. */
export function encodeRecoveryKey(key: Uint8Array): string {
  return groupRecoveryCode(recoveryKeyCharacters(key))
}

export type TypedRecoveryCode =
  /** The recovery key of 1.3.0 and later. */
  | { kind: 'key'; key: Uint8Array }
  /** The code of 1.1.1–1.2.0: the seed of that phone's device key. */
  | { kind: 'seed'; seed: Uint8Array }
  | { kind: 'bad'; problem: RecoveryCodeProblem }

function keyOf(characters: string): Uint8Array | null {
  let value = 0n
  for (const character of characters) value = (value << 5n) | BigInt(RECOVERY_ALPHABET.indexOf(character))
  const given = Number(value & BigInt((1 << CHECKSUM_BITS) - 1))
  value >>= BigInt(CHECKSUM_BITS)
  const key = new Uint8Array(RECOVERY_KEY_BYTES)
  for (let index = RECOVERY_KEY_BYTES - 1; index >= 0; index -= 1) {
    key[index] = Number(value & 0xffn)
    value >>= 8n
  }
  return checksumOf(key) === given ? key : null
}

/** What the person typed: a recovery key, a code of 1.1.1–1.2.0, or why it is neither. */
export async function readTypedRecoveryCode(text: string): Promise<TypedRecoveryCode> {
  const characters = normalizeRecoveryCode(text)
  if (characters.length === 0) return { kind: 'bad', problem: 'empty' }
  if ([...characters].some((character) => !RECOVERY_ALPHABET.includes(character))) {
    return { kind: 'bad', problem: 'characters' }
  }
  if (characters.length === RECOVERY_CODE_LENGTH) {
    const old = await decodeRecoveryCode(characters)
    return old.ok ? { kind: 'seed', seed: old.seed } : { kind: 'bad', problem: old.problem }
  }
  if (characters.length !== RECOVERY_KEY_CODE_LENGTH) return { kind: 'bad', problem: 'length' }
  const key = keyOf(characters)
  return key ? { key, kind: 'key' } : { kind: 'bad', problem: 'checksum' }
}

/**
 * Two different groups (0–6) for the person to type back after writing the code down, picked from the
 * system's random source so that a photo of one screen never answers the check.
 */
export function pickCheckGroups(): [number, number] {
  const [a, b] = globalThis.crypto.getRandomValues(new Uint8Array(2))
  const first = a! % RECOVERY_KEY_GROUPS
  const second = (first + 1 + (b! % (RECOVERY_KEY_GROUPS - 1))) % RECOVERY_KEY_GROUPS
  return first < second ? [first, second] : [second, first]
}

/** Whether `typed` is group `index` (0–6) of the code of `key`, forgiving case and look-alikes. */
export function groupMatches(key: Uint8Array, index: number, typed: string): boolean {
  const characters = recoveryKeyCharacters(key)
  return normalizeRecoveryCode(typed) === characters.slice(index * 4, index * 4 + 4)
}
