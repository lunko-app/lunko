import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { MemoryNameStore } from '../src/names.ts'
import { signInMessageText, type WalletChallenge } from '../src/siws.ts'
import { MemoryWalletStore } from '../src/wallets.ts'
import { walletSignInText } from '../../xmtp/pay-request.ts'
import { fakeMainnet, MAINNET, newKeys, sgtMintData, signWith, type Keys } from './fake-mainnet.ts'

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

    // The same answer by POST, which keeps the address out of the URL that hosting logs keep.
    const ask = (handle: string, body: unknown) => post(`${base}/names/${handle}/wallet`, body)
    assert.deepEqual(await json(await ask('olena_k', { address: wallet.address })), { bound: true, handle: 'olena_k' })
    assert.deepEqual(await json(await ask('olena_k', { address: newKeys().address })), {
      bound: false,
      handle: 'olena_k',
    })
    assert.deepEqual(await json(await ask('nobody_here', { address: wallet.address })), {
      bound: false,
      handle: 'nobody_here',
    })
    for (const body of [{}, { address: 'not-an-address' }, { address: 42 }, null, [wallet.address]]) {
      const refused = await ask('olena_k', body)
      assert.equal(refused.status, 400, JSON.stringify(body))
      assert.equal((await json(refused)).error, 'invalid_address')
    }
    assert.equal((await ask('olena_k', { address: wallet.address, pad: 'x'.repeat(200) })).status, 413)
    const plain = await fetch(`${base}/names/olena_k/wallet`, { body: wallet.address, method: 'POST' })
    assert.equal(plain.status, 415)

    // And with the name in the body too: neither the name nor the address sits in a request log.
    const askBody = (body: unknown) => post(`${base}/names/wallet`, body)
    assert.deepEqual(await json(await askBody({ handle: 'olena_k', address: wallet.address })), {
      bound: true,
      handle: 'olena_k',
    })
    assert.deepEqual(await json(await askBody({ handle: '@Olena_K', address: wallet.address })), {
      bound: true,
      handle: 'olena_k',
    })
    assert.deepEqual(await json(await askBody({ handle: 'olena_k', address: newKeys().address })), {
      bound: false,
      handle: 'olena_k',
    })
    assert.deepEqual(await json(await askBody({ handle: 'nobody_here', address: wallet.address })), {
      bound: false,
      handle: 'nobody_here',
    })
    for (const [body, error] of [
      [{ address: wallet.address }, 'invalid_handle'],
      [{ handle: 'olena_k' }, 'invalid_address'],
      [{ handle: 'olena_k', address: 'not-an-address' }, 'invalid_address'],
      [null, 'invalid_handle'],
      [[wallet.address], 'invalid_handle'],
    ] as const) {
      const refused = await askBody(body)
      assert.equal(refused.status, 400, JSON.stringify(body))
      assert.equal((await json(refused)).error, error, JSON.stringify(body))
    }
    assert.equal((await askBody({ handle: 'olena_k', address: wallet.address, pad: 'x'.repeat(200) })).status, 413)
    assert.equal((await fetch(`${base}/names/wallet`, { body: 'olena_k', method: 'POST' })).status, 415)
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
    // Every answer below is asked twice: by path and with the name in a JSON body; they must agree.
    const seekerOf = async (handle: string) => {
      const byPath = await json(await fetch(`${base}/names/${handle}/seeker`))
      assert.deepEqual(await json(await post(`${base}/names/seeker`, { handle })), byPath, handle)
      return byPath
    }

    assert.equal((await seekerOf('iryna_s')).seeker, false, 'no tap yet')
    assert.equal((await json(await badge(device, true))).reason, 'no_token')

    const mint = newKeys().address
    chain.mints.set(mint, sgtMintData())
    chain.holdings.set(wallet.address, [mint])
    const shown = await json(await badge(device, true))
    assert.equal(shown.seeker, true)
    assert.equal(shown.skr, null)
    assert.equal((await seekerOf('iryna_s')).seeker, true)

    // Another account with the same wallet cannot show the same token.
    const twin = newKeys()
    await claim(twin, 'iryna_two')
    await bind(twin, wallet)
    assert.equal((await badge(twin, true)).status, 409)

    // The token leaves the wallet: after the cache minute the badge goes and the mint is freed.
    chain.holdings.set(wallet.address, [])
    clock += 61_000
    assert.equal((await seekerOf('iryna_s')).seeker, false)
    chain.holdings.set(wallet.address, [mint])
    assert.equal((await json(await badge(twin, true))).seeker, true)
    assert.equal((await seekerOf('nobody_here')).seeker, false)
    for (const body of [{}, { handle: 'ab' }, null]) {
      assert.equal((await post(`${base}/names/seeker`, body)).status, 400, JSON.stringify(body))
    }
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
