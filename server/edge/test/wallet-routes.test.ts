import assert from 'node:assert/strict'
import { generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { getAddressDecoder, getAddressEncoder, type Address } from '@solana/addresses'

import { createEdgeApp } from '../src/app.ts'
import { SIGNED_MESSAGE } from '../src/auth.ts'
import type { Fetch } from '../src/coingecko.ts'
import { loadConfig } from '../src/config.ts'
import { MemoryNameStore } from '../src/names.ts'
import { signInMessageText, type WalletChallenge } from '../src/siws.ts'
import { SGT_GROUP, TOKEN_2022_PROGRAM } from '../src/solana-identity.ts'
import { MemoryWalletStore } from '../src/wallets.ts'
import { walletSignInText } from '../../xmtp/pay-request.ts'

const MAINNET = 'https://mainnet.rpc.invalid/'
const decoder = getAddressDecoder()
const encoder = getAddressEncoder()

interface Keys {
  hex: string
  address: string
  privateKey: KeyObject
}

function newKeys(): Keys {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)
  return { address: decoder.decode(raw), hex: raw.toString('hex'), privateKey }
}

const signWith = (keys: Keys, text: string) => sign(null, Buffer.from(text, 'utf8'), keys.privateKey)

/** A Genesis Token mint as Token-2022 stores it. */
function sgtMintData(): Buffer {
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

/** Mainnet as the badge routes see it: which wallets hold which Token-2022 mints. */
function fakeMainnet() {
  const holdings = new Map<string, string[]>()
  const mints = new Map<string, Buffer>()
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url) !== MAINNET) return new Response('not found', { status: 404 })
    const { method, params } = JSON.parse(String(init?.body)) as { method: string; params: unknown[] }
    const owner = params[0] as string
    let result: unknown
    if (method === 'getTokenAccountsByOwner') {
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
      result = { value: null }
    } else {
      throw new Error(`unexpected ${method}`)
    }
    return new Response(JSON.stringify({ id: 1, jsonrpc: '2.0', result }), { status: 200 })
  }) as Fetch
  return { fetchImpl, holdings, mints }
}

const post = (url: string, body: unknown) =>
  fetch(url, { body: JSON.stringify(body), headers: { 'content-type': 'application/json' }, method: 'POST' })

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const json = async (response: Response): Promise<any> => response.json()

describe('Lunko Edge · wallet binding and the Seeker badge', () => {
  let server: Server
  let base = ''
  let clock = Date.parse('2026-12-06T10:00:00Z')
  const chain = fakeMainnet()
  const mia = newKeys()

  before(async () => {
    const config = loadConfig({ RATE_LIMIT_PER_MINUTE: '1000', RPC_MAINNET_URL: MAINNET, SERVICE_KEYS: mia.hex })
    const app = createEdgeApp(config, {
      fetchImpl: chain.fetchImpl,
      log: () => undefined,
      names: new MemoryNameStore(),
      now: () => clock,
      wallets: new MemoryWalletStore(() => clock),
    })
    server = createServer((req, res) => void app.handle(req, res))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  after(() => server.close())

  async function deviceChallenge() {
    return (await json(await post(`${base}/auth/challenge`, {}))).nonce as string
  }

  async function claim(device: Keys, handle: string) {
    const nonce = await deviceChallenge()
    return post(`${base}/names`, {
      handle,
      nonce,
      publicKey: device.hex,
      signature: signWith(device, SIGNED_MESSAGE.nameClaim(handle, nonce)).toString('hex'),
    })
  }

  async function signIn(wallet: Keys) {
    const challenge = (await json(await post(`${base}/wallet/challenge`, {}))) as WalletChallenge
    const message = Buffer.from(signInMessageText(challenge, wallet.address), 'utf8')
    return {
      nonce: challenge.nonce,
      wallet: {
        address: wallet.address,
        message: message.toString('base64'),
        signature: signWith(wallet, message.toString('utf8')).toString('base64'),
      },
    }
  }

  async function bind(device: Keys, wallet: Keys, signed?: Awaited<ReturnType<typeof signIn>>) {
    const proof = signed ?? (await signIn(wallet))
    return post(`${base}/wallet/bind`, {
      publicKey: device.hex,
      signature: signWith(device, SIGNED_MESSAGE.walletBind(proof.wallet.address, proof.nonce)).toString('hex'),
      wallet: proof.wallet,
    })
  }

  async function badge(device: Keys, show: boolean) {
    const nonce = await deviceChallenge()
    return post(`${base}/wallet/seeker-badge`, {
      nonce,
      publicKey: device.hex,
      show,
      signature: signWith(device, SIGNED_MESSAGE.seekerBadge(show, nonce)).toString('hex'),
    })
  }

  it('issues a mainnet sign-in for the identity site', async () => {
    const challenge = await json(await post(`${base}/wallet/challenge`, {}))
    assert.equal(challenge.domain, 'lunko.app')
    assert.equal(challenge.uri, 'https://lunko.app')
    assert.equal(challenge.chainId, 'solana:mainnet')
  })

  it('binds a wallet to an account with a @name once both signed, and answers only yes or no about it', async () => {
    const device = newKeys()
    const wallet = newKeys()
    assert.equal((await claim(device, 'olena_k')).status, 201)

    const signed = await signIn(wallet)
    const bound = await bind(device, wallet, signed)
    assert.equal(bound.status, 200)
    assert.equal((await json(bound)).address, wallet.address)
    assert.equal((await bind(device, wallet, signed)).status, 409, 'a sign-in works once')

    const yes = await json(await fetch(`${base}/names/olena_k/wallet?address=${wallet.address}`))
    assert.deepEqual(yes, { bound: true, handle: 'olena_k' })
    const no = await json(await fetch(`${base}/names/olena_k/wallet?address=${newKeys().address}`))
    assert.equal(no.bound, false)
  })

  it('refuses a binding without a @name or with a device signature over another address', async () => {
    const stranger = newKeys()
    assert.equal((await bind(stranger, newKeys())).status, 403)

    const device = newKeys()
    assert.equal((await claim(device, 'taras_m')).status, 201)
    const wallet = newKeys()
    const signed = await signIn(wallet)
    const forged = await post(`${base}/wallet/bind`, {
      publicKey: device.hex,
      signature: signWith(device, SIGNED_MESSAGE.walletBind(newKeys().address, signed.nonce)).toString('hex'),
      wallet: signed.wallet,
    })
    assert.equal(forged.status, 401)
  })

  it('shows the badge only after the tap, only with a Genesis Token, one token per account', async () => {
    const device = newKeys()
    const wallet = newKeys()
    await claim(device, 'iryna_s')
    await bind(device, wallet)

    assert.equal((await json(await fetch(`${base}/names/iryna_s/seeker`))).seeker, false, 'no tap yet')
    assert.equal((await json(await badge(device, true))).reason, 'no_token')

    const mint = newKeys().address
    chain.mints.set(mint, sgtMintData())
    chain.holdings.set(wallet.address, [mint])
    const shown = await json(await badge(device, true))
    assert.equal(shown.seeker, true)
    assert.equal(shown.skr, null)
    assert.equal((await json(await fetch(`${base}/names/iryna_s/seeker`))).seeker, true)

    // Another account with the same wallet cannot show the same token.
    const twin = newKeys()
    await claim(twin, 'iryna_two')
    await bind(twin, wallet)
    assert.equal((await badge(twin, true)).status, 409)

    // The token leaves the wallet: after the cache minute the badge goes and the mint is freed.
    chain.holdings.set(wallet.address, [])
    clock += 61_000
    assert.equal((await json(await fetch(`${base}/names/iryna_s/seeker`))).seeker, false)
    chain.holdings.set(wallet.address, [mint])
    assert.equal((await json(await badge(twin, true))).seeker, true)
  })

  it('lets our own service claim its reserved name and bind its wallet', async () => {
    assert.equal((await claim(mia, 'mia_demo')).status, 201)
    assert.equal((await claim(newKeys(), 'support')).status, 409)
    const wallet = newKeys()
    // Mia's server builds the sign-in text itself (server/xmtp/pay-request.ts); Edge must accept it.
    const challenge = (await json(await post(`${base}/wallet/challenge`, {}))) as WalletChallenge
    assert.equal(walletSignInText(challenge, wallet.address), signInMessageText(challenge, wallet.address))
    const message = Buffer.from(walletSignInText(challenge, wallet.address), 'utf8')
    const signed = {
      nonce: challenge.nonce,
      wallet: {
        address: wallet.address,
        message: message.toString('base64'),
        signature: signWith(wallet, message.toString('utf8')).toString('base64'),
      },
    }
    assert.equal((await bind(mia, wallet, signed)).status, 200)
    const answer = await json(await fetch(`${base}/names/mia_demo/wallet?address=${wallet.address}`))
    assert.equal(answer.bound, true)
    assert.equal((await json(await fetch(`${base}/names/mia_demo/seeker`))).seeker, false)
  })
})
