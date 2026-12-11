// Solana mainnet as the identity routes see it: which wallets hold which Token-2022 mints (Seeker
// Genesis Tokens) and which `.skr` names exist. Every account is made up; the layouts follow the
// programs Edge decodes, and the program addresses are written out here on purpose, so that a
// typo in Edge's own copy fails a test.

import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'

import { getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, type Address } from '@solana/addresses'

import type { Fetch } from '../src/coingecko.ts'
import { SGT_GROUP, TOKEN_2022_PROGRAM } from '../src/solana-identity.ts'

export const MAINNET = 'https://mainnet.rpc.invalid/'

const ANS_PROGRAM = 'ALTNSZ46uaAUU7XUV6awvdorLGqAsPwa9shm7h4uP2FK' as Address
const SKR_PARENT = 'F3A8kuikEiu6k2399oSJ1PWfcJYDHqpwoQ2e8psSDNuF' as Address
const TLD_HOUSE_PROGRAM = 'TLDHkysf5pCnKsVA4gXpNvmy7psXLPEu4LAdDJthT9S' as Address
const MAIN_DOMAIN_DISCRIMINATOR = Buffer.from([109, 239, 227, 199, 98, 226, 66, 175])

const decoder = getAddressDecoder()
const encoder = getAddressEncoder()

export interface Keys {
  /** The Ed25519 public key, 64 hex characters (a device key or a secret Name Key). */
  hex: string
  /** The same key as a Solana address (a wallet). */
  address: string
  privateKey: KeyObject
}

export function newKeys(): Keys {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)
  return { address: decoder.decode(raw), hex: raw.toString('hex'), privateKey }
}

export const signWith = (keys: Keys, text: string) => sign(null, Buffer.from(text, 'utf8'), keys.privateKey)

/** A Genesis Token mint as Token-2022 stores it. */
export function sgtMintData(): Buffer {
  const base = Buffer.alloc(166)
  base[165] = 1
  const tlv = (type: number, body: Buffer) => {
    const header = Buffer.alloc(4)
    header.writeUInt16LE(type, 0)
    header.writeUInt16LE(body.length, 2)
    return Buffer.concat([header, body])
  }
  const group = Buffer.from(encoder.encode(SGT_GROUP as Address))
  return Buffer.concat([
    base,
    tlv(18, Buffer.concat([Buffer.alloc(32, 1), group])),
    tlv(23, Buffer.concat([Buffer.alloc(32, 2), group, Buffer.alloc(8, 0)])),
  ])
}

const pda = async (programAddress: Address, seeds: (string | Uint8Array)[]) =>
  (await getProgramDerivedAddress({ programAddress, seeds }))[0] as string

/** An ANS name record under `.skr`: parent at 8, owner at 40, expiry at 104. */
function nameRecord(owner: string, expiresAt: bigint): Buffer {
  const data = Buffer.alloc(200)
  data.set(encoder.encode(SKR_PARENT), 8)
  data.set(encoder.encode(owner as Address), 40)
  data.writeBigUInt64LE(expiresAt, 104)
  return data
}

/** A TLD House `MainDomain` account that points at `<label>.skr`. */
function mainDomainData(label: string): Buffer {
  const text = (value: string) => {
    const bytes = Buffer.from(value, 'utf8')
    const length = Buffer.alloc(4)
    length.writeUInt32LE(bytes.length, 0)
    return Buffer.concat([length, bytes])
  }
  return Buffer.concat([MAIN_DOMAIN_DISCRIMINATOR, Buffer.alloc(32, 9), text('.skr'), text(label)])
}

/** How mainnet fails: unreachable, rate-limited, down, an unreadable 200, an RPC error, or no answer at all. */
export type Outage = 'network' | 'busy' | 'down' | 'garbled' | 'rpc_error' | 'hang'

export function fakeMainnet() {
  const holdings = new Map<string, string[]>()
  const mints = new Map<string, Buffer>()
  const accounts = new Map<string, { owner: string; data: Buffer }>()
  let calls = 0
  let outage: Outage | null = null
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) !== MAINNET) return new Response('not found', { status: 404 })
    calls += 1
    if (outage === 'network') throw new TypeError('fetch failed')
    if (outage === 'hang') {
      // Answers nothing until the caller gives up.
      return new Promise<Response>((_, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
      })
    }
    if (outage === 'busy') return new Response('too many requests', { status: 429 })
    if (outage === 'down') return new Response('service unavailable', { status: 503 })
    if (outage === 'garbled') return new Response('<html>maintenance</html>', { status: 200 })
    if (outage === 'rpc_error') {
      return new Response(
        JSON.stringify({ id: 1, jsonrpc: '2.0', error: { code: -32005, message: 'Node is behind' } }),
        {
          status: 200,
        },
      )
    }
    const { method, params } = JSON.parse(String(init?.body)) as { method: string; params: unknown[] }
    let result: unknown
    if (method === 'getTokenAccountsByOwner') {
      const owner = params[0] as string
      const filter = params[1] as { mint?: string }
      const held = (holdings.get(owner) ?? []).filter((mint) => !filter.mint || mint === filter.mint)
      result = {
        value: held.map((mint) => ({
          account: { data: { parsed: { info: { mint, tokenAmount: { amount: '1' } } } } },
        })),
      }
    } else if (method === 'getMultipleAccounts') {
      result = {
        value: (params[0] as string[]).map((mint) => {
          const data = mints.get(mint)
          return data ? { data: [data.toString('base64'), 'base64'], owner: TOKEN_2022_PROGRAM } : null
        }),
      }
    } else if (method === 'getAccountInfo') {
      const account = accounts.get(params[0] as string)
      result = { value: account ? { data: [account.data.toString('base64'), 'base64'], owner: account.owner } : null }
    } else {
      throw new Error(`unexpected ${method}`)
    }
    return new Response(JSON.stringify({ id: 1, jsonrpc: '2.0', result }), { status: 200 })
  }) as Fetch

  return {
    fetchImpl,
    holdings,
    mints,
    accounts,
    /** RPC calls made so far. */
    calls: () => calls,
    /** Makes every later call fail one way, or answer again with `null`. */
    fail(mode: Outage | null): void {
      outage = mode
    },
    /** Gives `wallet` a new Seeker Genesis Token; returns its mint. */
    giveGenesisToken(wallet: string): string {
      const mint = newKeys().address
      mints.set(mint, sgtMintData())
      holdings.set(wallet, [...(holdings.get(wallet) ?? []), mint])
      return mint
    },
    /** Registers `<label>.skr` to `owner`; `primary` also makes it the owner's main name. */
    async registerSkr(label: string, owner: string, options: { primary?: boolean; expiresAt?: bigint } = {}) {
      const hashed = createHash('sha256').update(`ALT Name Service${label}`).digest()
      const nameAccount = await pda(ANS_PROGRAM, [
        hashed,
        new Uint8Array(32),
        new Uint8Array(encoder.encode(SKR_PARENT)),
      ])
      accounts.set(nameAccount, { owner: ANS_PROGRAM, data: nameRecord(owner, options.expiresAt ?? 0n) })
      if (options.primary) {
        const mainDomain = await pda(TLD_HOUSE_PROGRAM, [
          'main_domain',
          new Uint8Array(encoder.encode(owner as Address)),
        ])
        accounts.set(mainDomain, { owner: TLD_HOUSE_PROGRAM, data: mainDomainData(label) })
      }
    },
  }
}
