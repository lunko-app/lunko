// Seeker identity facts read from Solana mainnet for the wallet an account bound: the Seeker
// Genesis Token (a Token-2022 mint in the SGT group) and the primary `.skr` name. The logic follows
// @solana-mobile/skr-genesis-token and @solana-mobile/skr-domain, so that Edge, not the phone,
// decides whether a badge or a name is real (H-07). The keyed RPC URL never leaves Edge.

import { createHash } from 'node:crypto'

import {
  getAddressDecoder,
  getAddressEncoder,
  getProgramDerivedAddress,
  isAddress,
  type Address,
} from '@solana/addresses'

import type { Fetch } from './coingecko.ts'
import { HttpError, UpstreamError } from './http.ts'

/** Group mint of the Seeker Genesis Token collection; every SGT's metadata pointer targets it too. */
export const SGT_GROUP = 'GT22s89nU4iWFkNXj1Bw6uYhJJWDRPpShHt4Bk8f99Te'
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'

const ANS_PROGRAM = 'ALTNSZ46uaAUU7XUV6awvdorLGqAsPwa9shm7h4uP2FK' as Address
const NAME_HOUSE_PROGRAM = 'NH3uX6FtVE2fNREAioP7hm5RaozotZxeL6khU1EHx51' as Address
const SKR_PARENT = 'F3A8kuikEiu6k2399oSJ1PWfcJYDHqpwoQ2e8psSDNuF' as Address
const SKR_TLD_HOUSE = '4RKP4BEMu5sXBfXSH7xN2owtQrnAJvhhwtBBmj9JEYkA' as Address
const TLD_HOUSE_PROGRAM = 'TLDHkysf5pCnKsVA4gXpNvmy7psXLPEu4LAdDJthT9S' as Address

// Token-2022 mint layout: account type at 165, TLV extensions from 166 (u16 type, u16 length).
const ACCOUNT_TYPE_OFFSET = 165
const ACCOUNT_TYPE_MINT = 1
const EXTENSIONS_OFFSET = 166
const EXTENSION_METADATA_POINTER = 18
const EXTENSION_TOKEN_GROUP_MEMBER = 23
const METADATA_POINTER_LENGTH = 64
const TOKEN_GROUP_MEMBER_LENGTH = 72

// TLD House `MainDomain` account: Anchor discriminator, name account, then `tld` and `domain` strings.
const MAIN_DOMAIN_DISCRIMINATOR = Buffer.from([109, 239, 227, 199, 98, 226, 66, 175])
const MAIN_DOMAIN_TLD_OFFSET = 40
const NAME_RECORD_HEADER_LENGTH = 200

/** A wallet with more Token-2022 mints than this is read only up to it. */
const MAX_MINTS = 500
const MINTS_PER_BATCH = 100

const addressDecoder = getAddressDecoder()
const addressEncoder = getAddressEncoder()

export function isWalletAddress(value: unknown): value is string {
  return typeof value === 'string' && isAddress(value)
}

/** The 32 bytes of a base58 address. */
export function addressBytes(address: string): Uint8Array {
  return new Uint8Array(addressEncoder.encode(address as Address))
}

function addressAt(data: Buffer, offset: number): string {
  return addressDecoder.decode(data, offset)
}

/** How long a mainnet call may take before it counts as not answered, unless the caller says less. */
const MAINNET_TIMEOUT_MS = 10_000

/** Minimal JSON-RPC reader for the mainnet upstream. */
export class SolanaReader {
  calls = 0
  private readonly url: string
  private readonly fetchImpl: Fetch

  constructor(url: string, fetchImpl: Fetch = fetch) {
    this.url = url
    this.fetchImpl = fetchImpl
  }

  async call<T>(method: string, params: unknown[], timeoutMs = MAINNET_TIMEOUT_MS): Promise<T> {
    this.calls += 1
    let response: Response
    try {
      response = await this.fetchImpl(this.url, {
        body: JSON.stringify({ id: 1, jsonrpc: '2.0', method, params }),
        headers: { accept: 'application/json', 'content-type': 'application/json' },
        method: 'POST',
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch {
      throw new HttpError(504, 'upstream_timeout', 'mainnet RPC did not answer')
    }
    if (!response.ok) throw new UpstreamError(response.status)
    const body = (await response.json()) as { result?: T; error?: unknown }
    if (body.error !== undefined || !('result' in body)) throw new UpstreamError(502)
    return body.result as T
  }

  async accountData(address: string, timeoutMs?: number): Promise<{ owner: string; data: Buffer } | null> {
    const answer = await this.call<{ value: { owner: string; data: [string, string] } | null }>(
      'getAccountInfo',
      [address, { commitment: 'confirmed', encoding: 'base64' }],
      timeoutMs,
    )
    return answer.value ? { owner: answer.value.owner, data: Buffer.from(answer.value.data[0], 'base64') } : null
  }
}

/** True when the raw data of a Token-2022 mint describes a Seeker Genesis Token. */
export function isGenesisTokenMint(data: Buffer): boolean {
  if (data.length < EXTENSIONS_OFFSET || data[ACCOUNT_TYPE_OFFSET] !== ACCOUNT_TYPE_MINT) return false
  let group: string | undefined
  let metadataAddress: string | undefined
  let offset = EXTENSIONS_OFFSET
  while (offset + 4 <= data.length) {
    const type = data.readUInt16LE(offset)
    const length = data.readUInt16LE(offset + 2)
    const start = offset + 4
    const end = start + length
    if (type === 0 || end > data.length) break
    if (type === EXTENSION_METADATA_POINTER && length === METADATA_POINTER_LENGTH) {
      metadataAddress = addressAt(data, start + 32)
    } else if (type === EXTENSION_TOKEN_GROUP_MEMBER && length === TOKEN_GROUP_MEMBER_LENGTH) {
      group = addressAt(data, start + 32)
    }
    offset = end
  }
  return group === SGT_GROUP && metadataAddress === SGT_GROUP
}

interface ParsedTokenAccount {
  account: { data: { parsed?: { info?: { mint?: string; tokenAmount?: { amount?: string } } } } }
}

function heldMints(accounts: ParsedTokenAccount[]): string[] {
  const mints = new Set<string>()
  for (const { account } of accounts) {
    const info = account.data.parsed?.info
    if (!info?.mint || !info.tokenAmount?.amount || info.tokenAmount.amount === '0') continue
    mints.add(info.mint)
  }
  return [...mints]
}

/** Mints of the Seeker Genesis Tokens that `owner` holds now. */
export async function findGenesisTokens(reader: SolanaReader, owner: string): Promise<string[]> {
  const accounts = await reader.call<{ value: ParsedTokenAccount[] }>('getTokenAccountsByOwner', [
    owner,
    { programId: TOKEN_2022_PROGRAM },
    { commitment: 'confirmed', encoding: 'jsonParsed' },
  ])
  const mints = heldMints(accounts.value).slice(0, MAX_MINTS)
  const found: string[] = []
  for (let start = 0; start < mints.length; start += MINTS_PER_BATCH) {
    const batch = mints.slice(start, start + MINTS_PER_BATCH)
    const answer = await reader.call<{ value: ({ owner: string; data: [string, string] } | null)[] }>(
      'getMultipleAccounts',
      [batch, { commitment: 'confirmed', encoding: 'base64' }],
    )
    answer.value.forEach((account, index) => {
      if (account?.owner !== TOKEN_2022_PROGRAM) return
      if (isGenesisTokenMint(Buffer.from(account.data[0], 'base64'))) found.push(batch[index] as string)
    })
  }
  return found
}

/** True when `owner` still holds a token of `mint`, checked again at every display (H-07). */
export async function holdsToken(reader: SolanaReader, owner: string, mint: string): Promise<boolean> {
  const accounts = await reader.call<{ value: ParsedTokenAccount[] }>('getTokenAccountsByOwner', [
    owner,
    { mint },
    { commitment: 'confirmed', encoding: 'jsonParsed' },
  ])
  return heldMints(accounts.value).includes(mint)
}

/** The bare lowercase label of a `.skr` name, or null for anything that is not one label. */
export function skrLabel(name: string): string | null {
  let label = name.trim().toLowerCase()
  if (label.endsWith('.skr')) label = label.slice(0, -4)
  return label.length > 0 && !label.includes('.') ? label : null
}

function readString(data: Buffer, offset: number): [string, number] | null {
  if (offset + 4 > data.length) return null
  const length = data.readUInt32LE(offset)
  const start = offset + 4
  const end = start + length
  if (end > data.length) return null
  return [data.subarray(start, end).toString('utf8'), end]
}

async function pda(programAddress: Address, seeds: (string | Uint8Array)[]): Promise<string> {
  const [found] = await getProgramDerivedAddress({ programAddress, seeds })
  return found
}

/**
 * The current owner of a `.skr` name, or null when it is not registered, expired or wrapped as an
 * NFT. One mainnet call, given up after `timeoutMs` when the caller sets it.
 */
export async function resolveSkrName(
  reader: SolanaReader,
  name: string,
  nowSeconds: number,
  timeoutMs?: number,
): Promise<string | null> {
  const label = skrLabel(name)
  if (!label) return null
  const hashed = createHash('sha256').update(`ALT Name Service${label}`).digest()
  const nameAccount = await pda(ANS_PROGRAM, [hashed, new Uint8Array(32), addressBytes(SKR_PARENT)])
  const account = await reader.accountData(nameAccount, timeoutMs)
  if (!account || account.data.length < NAME_RECORD_HEADER_LENGTH) return null
  const { data } = account
  if (addressAt(data, 8) !== SKR_PARENT) return null
  const expiresAt = data.readBigUInt64LE(104)
  if (expiresAt !== 0n && expiresAt < BigInt(nowSeconds)) return null
  const owner = addressAt(data, 40)
  // A wrapped name belongs to whoever holds its NFT; that is not checked here, so no name is shown.
  const nameHouse = await pda(NAME_HOUSE_PROGRAM, ['name_house', addressBytes(SKR_TLD_HOUSE)])
  const nftRecord = await pda(NAME_HOUSE_PROGRAM, ['nft_record', addressBytes(nameHouse), addressBytes(nameAccount)])
  return owner === nftRecord ? null : owner
}

/**
 * The primary `.skr` name of `wallet` as `alice.skr`, or null. The wallet's `MainDomain` account
 * points at the name but is not updated when the name moves or expires, so the name is resolved
 * forward and its owner compared with the wallet.
 */
export async function primarySkrName(reader: SolanaReader, wallet: string, nowSeconds: number): Promise<string | null> {
  const mainDomain = await pda(TLD_HOUSE_PROGRAM, ['main_domain', addressBytes(wallet)])
  const account = await reader.accountData(mainDomain)
  if (!account) return null
  const { data } = account
  if (data.length < MAIN_DOMAIN_TLD_OFFSET || !data.subarray(0, 8).equals(MAIN_DOMAIN_DISCRIMINATOR)) return null
  const tld = readString(data, MAIN_DOMAIN_TLD_OFFSET)
  if (!tld || tld[0] !== '.skr') return null
  const domain = readString(data, tld[1])
  if (!domain) return null
  const owner = await resolveSkrName(reader, domain[0], nowSeconds)
  return owner === wallet ? `${domain[0]}.skr` : null
}
