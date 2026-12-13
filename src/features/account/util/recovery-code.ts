import { getBaseXResliceDecoder, getBaseXResliceEncoder } from '@solana/kit'

// The recovery key as the person sees it: the 32-byte seed of this phone's device key and a
// 3-byte checksum, written in Crockford's base32 (no I, L, O or U) and grouped in fours. It is a
// code, never words, so it cannot be taken for a wallet's secret phrase. Typing it back is
// forgiving: any case, spaces, dashes and line breaks are ignored, O reads as 0, I and L as 1.
// The checksum is the first bytes of the seed's SHA-256 (WebCrypto); it catches a typo before
// anything is asked of Lunko Edge. The encoding itself comes from @solana/kit.

/** Crockford's base32 alphabet: digits and capitals without I, L, O and U. */
export const RECOVERY_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'

const SEED_BYTES = 32
const CHECKSUM_BYTES = 3
/** 35 bytes are exactly 280 bits: 56 characters of five bits, no padding. */
export const RECOVERY_CODE_LENGTH = ((SEED_BYTES + CHECKSUM_BYTES) * 8) / 5
const GROUP = 4

/** Bytes to characters (the decoder of bytes) and characters to bytes (the encoder of a string). */
const toCharacters = getBaseXResliceDecoder(RECOVERY_ALPHABET, 5)
const toBytes = getBaseXResliceEncoder(RECOVERY_ALPHABET, 5)

async function checksumOf(seed: Uint8Array): Promise<Uint8Array> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) throw new Error('WebCrypto is missing')
  const digest = new Uint8Array(await subtle.digest('SHA-256', Uint8Array.from(seed)))
  return digest.slice(0, CHECKSUM_BYTES)
}

/** The code's characters in groups of four, joined by `separator`. */
export function groupRecoveryCode(code: string, separator = ' '): string {
  const groups: string[] = []
  for (let index = 0; index < code.length; index += GROUP) groups.push(code.slice(index, index + GROUP))
  return groups.join(separator)
}

/** The recovery key of `seed`: 56 characters in fourteen groups of four, separated by spaces. */
export async function encodeRecoveryCode(seed: Uint8Array): Promise<string> {
  if (seed.length !== SEED_BYTES) throw new Error('A device key seed is 32 bytes')
  const payload = new Uint8Array(SEED_BYTES + CHECKSUM_BYTES)
  payload.set(seed)
  payload.set(await checksumOf(seed), SEED_BYTES)
  return groupRecoveryCode(toCharacters.decode(payload))
}

/**
 * The code as typed or pasted, reduced to its characters: upper case, without spaces, dashes or
 * other separators, with O read as 0 and I and L as 1. Anything else stays, so a wrong letter fails.
 */
export function normalizeRecoveryCode(text: string): string {
  return text
    .toUpperCase()
    .replace(/[\s​-‍⁠﻿\-‐‑‒–—_.·]/gu, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
}

export type RecoveryCodeProblem = 'empty' | 'length' | 'characters' | 'checksum'

export type DecodedRecoveryCode = { ok: true; seed: Uint8Array } | { ok: false; problem: RecoveryCodeProblem }

/** The seed in a typed recovery key, or why it cannot be one. */
export async function decodeRecoveryCode(text: string): Promise<DecodedRecoveryCode> {
  const code = normalizeRecoveryCode(text)
  if (code.length === 0) return { ok: false, problem: 'empty' }
  if ([...code].some((character) => !RECOVERY_ALPHABET.includes(character))) {
    return { ok: false, problem: 'characters' }
  }
  if (code.length !== RECOVERY_CODE_LENGTH) return { ok: false, problem: 'length' }
  const payload = toBytes.encode(code)
  if (payload.length !== SEED_BYTES + CHECKSUM_BYTES) return { ok: false, problem: 'length' }
  const seed = Uint8Array.from(payload.slice(0, SEED_BYTES))
  const expected = await checksumOf(seed)
  const given = payload.slice(SEED_BYTES)
  if (!expected.every((byte, index) => byte === given[index])) return { ok: false, problem: 'checksum' }
  return { ok: true, seed }
}
