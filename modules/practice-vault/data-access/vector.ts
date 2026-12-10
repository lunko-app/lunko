import { type Address, AccountRole, address, getProgramDerivedAddress } from '@solana/kit'

import { concat, pubkey, sha256, text, u16, u64, u8 } from './bytes'

// Instructions and digests of the Vector program for an ML-DSA-44 account. Adapted from Vector's
// TypeScript SDK (github.com/blueshift-gg/vector, sdk/ts/src instructions.ts, digest.ts and scheme.ts;
// MIT License, Copyright (c) 2026 Blueshift Labs Limited, full text in VECTOR-LICENSE.txt beside this file)
// for @solana/kit instructions, without the SDK's JavaScript cryptography: the phone's native module signs.
// The same encoding runs on devnet in the pq-vault client.

export const SYSVAR_INSTRUCTIONS = address('Sysvar1nstructions1111111111111111111111111')
export const SYSTEM_PROGRAM = address('11111111111111111111111111111111')

/** ML-DSA-44 with an empty FIPS 204 context, as the program verifies it. */
export const MLDSA44 = { id: 5, signatureLength: 2420, publicKeyLength: 1312, storedLength: 1312 + 20544 } as const

const HEADER_LENGTH = 76 // nonce[32] seed[32] created[8] scheme bump system_bump pad
const MAX_PERMITTED_DATA_INCREASE = 10_240
const NEVER_EXPIRES = 0xffff_ffff_ffff_ffffn
const VALID_UNTIL_LENGTH = 8
const ADVANCE = 0
const PASSTHROUGH = 1
const INITIALIZE = 2
const SIGNED_PREFIX = text('vector:')

export const accountLength = () => HEADER_LENGTH + MLDSA44.storedLength

/** An instruction with its accounts and data spelled out, as @solana/kit takes it. */
export interface Ix {
  programAddress: Address
  accounts: { address: Address; role: AccountRole }[]
  data: Uint8Array
}

const isSigner = (role: AccountRole) => (role & 2) !== 0
const isWritable = (role: AccountRole) => (role & 1) !== 0
const roleOf = (signer: boolean, writable: boolean) => ((signer ? 2 : 0) | (writable ? 1 : 0)) as AccountRole

/** The account of an ML-DSA-44 key: `["vector", [5], sha256(public key)]`. */
export async function findVectorAccount(program: Address, publicKey: Uint8Array): Promise<Address> {
  if (publicKey.length !== MLDSA44.publicKeyLength) throw new Error('Unexpected public key length')
  const [account] = await getProgramDerivedAddress({
    programAddress: program,
    seeds: [text('vector'), u8(MLDSA44.id), await sha256(publicKey)],
  })
  return account
}

/** The account's current nonce: the first 32 bytes of its data. */
export const nonceOf = (accountData: Uint8Array) => accountData.subarray(0, 32)

/** Every `initialize` that creates the account: three for ML-DSA-44, all in one v1 transaction. */
export function initializeInstructions(
  program: Address,
  payer: Address,
  account: Address,
  publicKey: Uint8Array,
): Ix[] {
  const accounts = [
    { address: payer, role: AccountRole.WRITABLE_SIGNER },
    { address: account, role: AccountRole.WRITABLE },
    { address: SYSTEM_PROGRAM, role: AccountRole.READONLY },
  ]
  const first: Ix = { programAddress: program, accounts, data: concat(u8(INITIALIZE), u8(MLDSA44.id), publicKey) }
  const calls = Math.ceil(accountLength() / MAX_PERMITTED_DATA_INCREASE)
  return [
    first,
    ...Array.from({ length: calls - 1 }, (): Ix => ({ programAddress: program, accounts, data: u8(INITIALIZE) })),
  ]
}

/** `advance`: verifies the account's signature over the transaction and moves its nonce. */
export function advanceInstruction(program: Address, account: Address, signature: Uint8Array): Ix {
  if (signature.length !== MLDSA44.signatureLength) throw new Error('Unexpected signature length')
  return {
    programAddress: program,
    accounts: [
      { address: account, role: AccountRole.WRITABLE },
      { address: SYSVAR_INSTRUCTIONS, role: AccountRole.READONLY },
    ],
    data: concat(u8(ADVANCE), u64(NEVER_EXPIRES), signature),
  }
}

/** `passthrough`: runs `inner` with the key's account as a signer; the advance before it covers it. */
export function passthroughInstruction(program: Address, account: Address, inner: Ix[]): Ix {
  const accounts = [
    { address: SYSVAR_INSTRUCTIONS, role: AccountRole.READONLY },
    { address: account, role: AccountRole.READONLY },
  ]
  const parts: Uint8Array[] = [u8(PASSTHROUGH), u8(1), u8(0), u8(inner.length)]
  for (const ix of inner) {
    accounts.push({ address: ix.programAddress, role: AccountRole.READONLY })
    for (const meta of ix.accounts) {
      accounts.push({
        address: meta.address,
        role: roleOf(isSigner(meta.role) && meta.address !== account, isWritable(meta.role)),
      })
    }
    parts.push(u8(ix.accounts.length), u16(ix.data.length), ix.data)
  }
  return { programAddress: program, accounts, data: concat(...parts) }
}

/** The instructions sysvar as the runtime writes it, the fee payer first as a writable signer. */
function instructionsSysvar(instructions: Ix[], feePayer: Address, current: number): Uint8Array {
  const flags = new Map<Address, number>([[feePayer, AccountRole.WRITABLE_SIGNER]])
  for (const ix of instructions) for (const m of ix.accounts) flags.set(m.address, (flags.get(m.address) ?? 0) | m.role)
  const offsets: number[] = []
  const body: Uint8Array[] = []
  let offset = 2 + 2 * instructions.length
  for (const ix of instructions) {
    offsets.push(offset)
    const chunk = [u16(ix.accounts.length)]
    for (const m of ix.accounts) {
      const merged = flags.get(m.address) as AccountRole
      chunk.push(u8((isSigner(merged) ? 1 : 0) | (isWritable(merged) ? 2 : 0)), pubkey(m.address))
    }
    chunk.push(pubkey(ix.programAddress), u16(ix.data.length), ix.data)
    const encoded = concat(...chunk)
    body.push(encoded)
    offset += encoded.length
  }
  return concat(u16(instructions.length), ...offsets.map(u16), ...body, u16(current))
}

/** What the key approves: SHA-256 of the instructions sysvar with the advance's signature cut out. */
export async function advanceMessage(instructions: Ix[], advanceIndex: number, feePayer: Address): Promise<Uint8Array> {
  const sysvar = instructionsSysvar(instructions, feePayer, advanceIndex)
  const advance = instructions[advanceIndex]
  const offset = new DataView(sysvar.buffer, sysvar.byteOffset).getUint16(2 + 2 * advanceIndex, true)
  const dataEnd = offset + 2 + 33 * advance.accounts.length + 32 + 2 + advance.data.length
  const cut = advance.data.length - 1 - VALID_UNTIL_LENGTH
  return sha256(sysvar.subarray(0, dataEnd - cut), sysvar.subarray(dataEnd))
}

/** `"vector:" || SHA256(message || nonce || account)`: the 39 bytes the phone's key signs. */
export async function signedMessage(message: Uint8Array, nonce: Uint8Array, account: Address): Promise<Uint8Array> {
  return concat(SIGNED_PREFIX, await sha256(message, nonce, pubkey(account)))
}

/** Same length as a real signature, so the message it gives is the same. */
export const placeholderSignature = () => new Uint8Array(MLDSA44.signatureLength)
