import { type Address, AccountRole, address, getProgramDerivedAddress } from '@solana/kit'

import { bool, bytes, concat, none, pubkey, Reader, text, u16, u32, u64, u128, u8, vec } from './bytes'
import { type Ix, SYSTEM_PROGRAM } from './vector'

// The Squads Smart Account Program, as the practice vault uses it: encoded from the program's IDL and
// source (github.com/Squads-Protocol/smart-account-program at c1e23c5), the same encoding that runs on
// devnet in the pq-vault client.

export const SQUADS = address('SMRTzfY6DfH5ik3TKiyLFfXexV8uSG3d2UksSCYdunG')
export const Permission = { Initiate: 1, Vote: 2, Execute: 4, All: 7 } as const

// Anchor discriminators: sha256("global:<name>")[0..8] (checked in squads.test.ts).
export const DISCRIMINATOR = {
  createSmartAccount: Uint8Array.of(197, 102, 253, 231, 77, 84, 50, 17),
  createTransaction: Uint8Array.of(227, 193, 53, 239, 55, 126, 112, 105),
  createProposal: Uint8Array.of(132, 116, 68, 174, 216, 160, 198, 22),
  approveProposal: Uint8Array.of(136, 108, 102, 85, 98, 114, 7, 147),
  executeTransaction: Uint8Array.of(231, 173, 49, 91, 235, 24, 68, 19),
}

const PREFIX = text('smart_account')
const pda = async (seeds: Uint8Array[]) => (await getProgramDerivedAddress({ programAddress: SQUADS, seeds }))[0]

export const programConfigAddress = () => pda([PREFIX, text('program_config')])
export const settingsAddress = (seed: bigint) => pda([PREFIX, text('settings'), u128(seed)])
export const vaultAddress = (settings: Address) => pda([PREFIX, pubkey(settings), text('smart_account'), u8(0)])
export const transactionAddress = (settings: Address, index: bigint) =>
  pda([PREFIX, pubkey(settings), text('transaction'), u64(index)])
export const proposalAddress = (settings: Address, index: bigint) =>
  pda([PREFIX, pubkey(settings), text('transaction'), u64(index), text('proposal')])

const { READONLY, WRITABLE, READONLY_SIGNER, WRITABLE_SIGNER } = AccountRole
const meta = (a: Address, role: AccountRole) => ({ address: a, role })
const ix = (accounts: Ix['accounts'], data: Uint8Array): Ix => ({ programAddress: SQUADS, accounts, data })

export interface Member {
  key: Address
  mask: number
}

/** `create_smart_account` without a settings authority: every change goes through the members. */
export function createSmartAccount(p: {
  programConfig: Address
  treasury: Address
  creator: Address
  settings: Address
  threshold: number
  members: Member[]
  timeLock: number
}): Ix {
  const data = concat(
    DISCRIMINATOR.createSmartAccount,
    none(), // settings_authority
    u16(p.threshold),
    vec(p.members, (m) => concat(pubkey(m.key), u8(m.mask))),
    u32(p.timeLock),
    none(), // rent_collector
    none(), // memo
  )
  return ix(
    [
      meta(p.programConfig, WRITABLE),
      meta(p.treasury, WRITABLE),
      meta(p.creator, WRITABLE_SIGNER),
      meta(SYSTEM_PROGRAM, READONLY),
      meta(SQUADS, READONLY),
      meta(p.settings, WRITABLE),
    ],
    data,
  )
}

/** The keys of a vault transaction message: the vault (its only signer), writable accounts, then read-only ones and programs. */
function messageKeys(vault: Address, instructions: Ix[]) {
  const writable: Address[] = []
  const readonly: Address[] = []
  const add = (list: Address[], a: Address) => {
    if (a !== vault && !writable.includes(a) && !readonly.includes(a)) list.push(a)
  }
  for (const i of instructions) for (const m of i.accounts) if (m.role & 1) add(writable, m.address)
  for (const i of instructions) {
    for (const m of i.accounts) if (!(m.role & 1)) add(readonly, m.address)
    add(readonly, i.programAddress)
  }
  return { writable, readonly, keys: [vault, ...writable, ...readonly] }
}

/** A transaction message the vault itself signs when it pays out. */
export function vaultMessage(vault: Address, instructions: Ix[]): Uint8Array {
  const { writable, keys } = messageKeys(vault, instructions)
  const index = (a: Address) => keys.indexOf(a)
  return concat(
    u8(1), // signers
    u8(1), // writable signers
    u8(writable.length),
    u8(keys.length),
    ...keys.map(pubkey),
    u8(instructions.length),
    ...instructions.map((i) =>
      concat(
        u8(index(i.programAddress)),
        u8(i.accounts.length),
        ...i.accounts.map((m) => u8(index(m.address))),
        u16(i.data.length),
        i.data,
      ),
    ),
    u8(0), // address table lookups
  )
}

/** The accounts `execute_transaction` takes after its own: the message's keys in order. */
export function vaultMessageAccounts(vault: Address, instructions: Ix[]): Ix['accounts'] {
  const { writable, readonly } = messageKeys(vault, instructions)
  return [meta(vault, WRITABLE), ...writable.map((a) => meta(a, WRITABLE)), ...readonly.map((a) => meta(a, READONLY))]
}

export function createTransaction(p: {
  settings: Address
  transaction: Address
  creator: Address
  message: Uint8Array
}): Ix {
  const data = concat(DISCRIMINATOR.createTransaction, u8(0), u8(0), u8(0), bytes(p.message), none())
  return ix(
    [
      meta(p.settings, WRITABLE),
      meta(p.transaction, WRITABLE),
      meta(p.creator, READONLY_SIGNER),
      meta(p.creator, WRITABLE_SIGNER), // rent payer
      meta(SYSTEM_PROGRAM, READONLY),
      meta(SQUADS, READONLY),
    ],
    data,
  )
}

export function createProposal(p: {
  settings: Address
  proposal: Address
  creator: Address
  transactionIndex: bigint
}): Ix {
  return ix(
    [
      meta(p.settings, READONLY),
      meta(p.proposal, WRITABLE),
      meta(p.creator, READONLY_SIGNER),
      meta(p.creator, WRITABLE_SIGNER), // rent payer
      meta(SYSTEM_PROGRAM, READONLY),
      meta(SQUADS, READONLY),
    ],
    concat(DISCRIMINATOR.createProposal, u64(p.transactionIndex), bool(false)),
  )
}

export function approveProposal(p: { settings: Address; signer: Address; proposal: Address }): Ix {
  return ix(
    [
      meta(p.settings, READONLY),
      meta(p.signer, WRITABLE_SIGNER),
      meta(p.proposal, WRITABLE),
      meta(SYSTEM_PROGRAM, READONLY),
      meta(SQUADS, READONLY),
    ],
    concat(DISCRIMINATOR.approveProposal, none()),
  )
}

export function executeTransaction(p: {
  settings: Address
  proposal: Address
  transaction: Address
  signer: Address
  messageAccounts: Ix['accounts']
}): Ix {
  return ix(
    [
      meta(p.settings, WRITABLE),
      meta(p.proposal, WRITABLE),
      meta(p.transaction, READONLY),
      meta(p.signer, READONLY_SIGNER),
      meta(SQUADS, READONLY),
      ...p.messageAccounts,
    ],
    DISCRIMINATOR.executeTransaction,
  )
}

export function decodeProgramConfig(data: Uint8Array) {
  const r = new Reader(data, 8)
  return { smartAccountIndex: r.u128(), authority: r.pubkey(), creationFee: r.u64(), treasury: r.pubkey() }
}

export function decodeSettings(data: Uint8Array) {
  const r = new Reader(data, 8)
  const seed = r.u128()
  r.pubkey() // settings authority
  const threshold = r.u16()
  const timeLock = r.u32()
  const transactionIndex = r.u64()
  r.u64() // stale transaction index
  r.option(() => r.pubkey()) // archival authority
  r.u64() // archivable after
  r.u8() // bump
  const members = r.vec(() => ({ key: r.pubkey(), mask: r.u8() }))
  return { seed, threshold, timeLock, transactionIndex, members }
}

const PROPOSAL_STATUS = ['Draft', 'Active', 'Rejected', 'Approved', 'Executing', 'Executed', 'Cancelled'] as const
export type ProposalStatus = (typeof PROPOSAL_STATUS)[number]

export function decodeProposal(data: Uint8Array) {
  const r = new Reader(data, 8)
  r.pubkey() // settings
  const transactionIndex = r.u64()
  r.pubkey() // rent collector
  const status = PROPOSAL_STATUS[r.u8()]
  const timestamp = status === 'Executing' ? null : r.i64()
  r.u8() // bump
  return { transactionIndex, status, timestamp, approved: r.vec(() => r.pubkey()), rejected: r.vec(() => r.pubkey()) }
}
