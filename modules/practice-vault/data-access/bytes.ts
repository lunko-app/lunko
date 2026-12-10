import { type Address, getAddressDecoder, getAddressEncoder, getUtf8Encoder } from '@solana/kit'

// Little-endian encoders and a reader for the practice vault's instructions and accounts. Hashing is
// the app's WebCrypto; nothing here signs.

const addressEncoder = getAddressEncoder()
const addressDecoder = getAddressDecoder()
const utf8 = getUtf8Encoder()

function fixed(length: number, write: (view: DataView) => void): Uint8Array {
  const out = new Uint8Array(length)
  write(new DataView(out.buffer))
  return out
}

export const u8 = (n: number) => Uint8Array.of(n)
export const u16 = (n: number) => fixed(2, (v) => v.setUint16(0, n, true))
export const u32 = (n: number) => fixed(4, (v) => v.setUint32(0, n, true))
export const u64 = (n: bigint | number) => fixed(8, (v) => v.setBigUint64(0, BigInt(n), true))
export const u128 = (n: bigint) =>
  fixed(16, (v) => {
    v.setBigUint64(0, n & 0xffff_ffff_ffff_ffffn, true)
    v.setBigUint64(8, n >> 64n, true)
  })
export const bool = (b: boolean) => u8(b ? 1 : 0)
export const text = (s: string) => new Uint8Array(utf8.encode(s))
export const pubkey = (a: Address) => new Uint8Array(addressEncoder.encode(a))
export const toAddress = (b: Uint8Array) => addressDecoder.decode(b)
export const bytes = (b: Uint8Array) => concat(u32(b.length), b)
export const vec = <T>(items: readonly T[], encode: (item: T) => Uint8Array) =>
  concat(u32(items.length), ...items.map(encode))
/** An absent Borsh option. */
export const none = () => u8(0)

export function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) {
    out.set(p, at)
    at += p.length
  }
  return out
}

export async function sha256(...parts: Uint8Array[]): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', concat(...parts)))
}

export function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i])
}

/** Reads Borsh fields in order from an account's data. */
export class Reader {
  private readonly view: DataView
  constructor(
    private readonly data: Uint8Array,
    private at = 0,
  ) {
    this.view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  }
  u8() {
    return this.data[this.at++]
  }
  u16() {
    const v = this.view.getUint16(this.at, true)
    this.at += 2
    return v
  }
  u32() {
    const v = this.view.getUint32(this.at, true)
    this.at += 4
    return v
  }
  u64() {
    const v = this.view.getBigUint64(this.at, true)
    this.at += 8
    return v
  }
  i64() {
    const v = this.view.getBigInt64(this.at, true)
    this.at += 8
    return v
  }
  u128() {
    const lo = this.u64()
    return lo + (this.u64() << 64n)
  }
  pubkey() {
    const a = toAddress(this.data.subarray(this.at, this.at + 32))
    this.at += 32
    return a
  }
  option<T>(read: () => T): T | null {
    return this.u8() === 0 ? null : read()
  }
  vec<T>(read: () => T): T[] {
    return Array.from({ length: this.u32() }, read)
  }
}
