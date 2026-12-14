import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { after, before, describe, it } from 'node:test'

import { createEdgeApp } from '../src/app.ts'
import { SIGNED_MESSAGE } from '../src/auth.ts'
import { loadConfig } from '../src/config.ts'
import { MemoryNameStore } from '../src/names.ts'
import { secondsToMidnight } from '../src/network-limits.ts'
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

    // There is no path or query form: neither the name nor the address sits in a request log.
    assert.equal((await fetch(`${base}/names/olena_k/wallet?address=${wallet.address}`)).status, 404)
    assert.equal((await post(`${base}/names/olena_k/wallet`, { address: wallet.address })).status, 404)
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
    assert.equal((await askBody({ handle: 'olena_k', address: wallet.address, pad: 'x'.repeat(1100) })).status, 413)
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
    // The name in a JSON body: there is no path form.
    assert.equal((await fetch(`${base}/names/iryna_s/seeker`)).status, 404)
    const seekerOf = async (handle: string) => json(await post(`${base}/names/seeker`, { handle }))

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

  it('spends the challenge of a badge tap and of an unbind: the same signed request works once', async () => {
    const device = newKeys()
    assert.equal((await claim(device, 'roman_once')).status, 201)
    assert.equal((await bind(device, newKeys())).status, 200)
    const nonce = await deviceChallenge()
    const tap = {
      nonce,
      publicKey: device.hex,
      show: false,
      signature: signWith(device, SIGNED_MESSAGE.seekerBadge(false, nonce)).toString('hex'),
    }
    assert.equal((await post(`${base}/wallet/seeker-badge`, tap)).status, 200)
    const tapAgain = await post(`${base}/wallet/seeker-badge`, tap)
    assert.equal(tapAgain.status, 409)
    assert.equal((await json(tapAgain)).error, 'nonce_used')
    const unbindNonce = await deviceChallenge()
    const unbind = {
      nonce: unbindNonce,
      publicKey: device.hex,
      signature: signWith(device, SIGNED_MESSAGE.walletUnbind(unbindNonce)).toString('hex'),
    }
    assert.equal((await post(`${base}/wallet/unbind`, unbind)).status, 200)
    const unbindAgain = await post(`${base}/wallet/unbind`, unbind)
    assert.equal(unbindAgain.status, 409)
    assert.equal((await json(unbindAgain)).error, 'nonce_used')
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
    const answer = await json(await post(`${base}/names/wallet`, { handle: 'mia_demo', address: wallet.address }))
    assert.equal(answer.bound, true)
    assert.equal((await json(await post(`${base}/names/seeker`, { handle: 'mia_demo' }))).seeker, false)
  })
})

describe('Lunko Edge · the Solana limit on the Seeker badge', () => {
  const LIMIT = 6
  const SOLANA_LIMITED = 'too many Solana reads from this network'

  it('counts a badge lookup past the kept minute and a badge tap, and a kept answer not at all', async () => {
    let clock = Date.parse('2026-12-06T10:00:00Z')
    const chain = fakeMainnet()
    const config = loadConfig({
      RATE_LIMIT_PER_MINUTE: String(LIMIT),
      RPC_MAINNET_URL: MAINNET,
      SKR_HOLD_UNTIL: '2026-12-01T00:00:00Z',
    })
    const app = createEdgeApp(config, {
      fetchImpl: chain.fetchImpl,
      log: () => undefined,
      names: new MemoryNameStore(),
      now: () => clock,
      wallets: new MemoryWalletStore(() => clock),
    })
    const server = createServer((req, res) => void app.handle(req, res))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const challenge = async () => (await json(await post(`${base}/auth/challenge`, {}))).nonce as string
    const rpcReads = (count: number) =>
      post(
        `${base}/rpc/mainnet`,
        Array.from({ length: count }, (_, id) => ({
          jsonrpc: '2.0',
          id,
          method: 'getAccountInfo',
          params: [newKeys().address],
        })),
      )
    const tap = async (device: Keys) => {
      const nonce = await challenge()
      return post(`${base}/wallet/seeker-badge`, {
        nonce,
        publicKey: device.hex,
        show: true,
        signature: signWith(device, SIGNED_MESSAGE.seekerBadge(true, nonce)).toString('hex'),
      })
    }
    try {
      // A @name with a bound wallet that holds a Genesis Token, its badge shown.
      const device = newKeys()
      const wallet = newKeys()
      const nonce = await challenge()
      const claimed = await post(`${base}/names`, {
        handle: 'marta_b',
        nonce,
        publicKey: device.hex,
        signature: signWith(device, SIGNED_MESSAGE.nameClaim('marta_b', nonce)).toString('hex'),
      })
      assert.equal(claimed.status, 201)
      const signIn = (await json(await post(`${base}/wallet/challenge`, {}))) as WalletChallenge
      const message = Buffer.from(signInMessageText(signIn, wallet.address), 'utf8')
      const bound = await post(`${base}/wallet/bind`, {
        publicKey: device.hex,
        signature: signWith(device, SIGNED_MESSAGE.walletBind(wallet.address, signIn.nonce)).toString('hex'),
        wallet: {
          address: wallet.address,
          message: message.toString('base64'),
          signature: signWith(wallet, message.toString('utf8')).toString('base64'),
        },
      })
      assert.equal(bound.status, 200)
      clock += 61_000
      const mint = newKeys().address
      chain.mints.set(mint, sgtMintData())
      chain.holdings.set(wallet.address, [mint])
      assert.equal((await json(await tap(device))).seeker, true)

      clock += 61_000
      const seekerOf = () => post(`${base}/names/seeker`, { handle: 'marta_b' })
      assert.equal((await json(await seekerOf())).seeker, true, 'read past the kept minute: counted')
      assert.notEqual((await rpcReads(LIMIT - 1)).status, 429, 'the rest of the minute used up on /rpc')
      const reads = chain.calls()
      assert.equal((await json(await seekerOf())).seeker, true, 'a kept answer takes nothing, even at the limit')
      const tapped = await tap(device)
      assert.deepEqual([tapped.status, (await json(tapped)).message], [429, SOLANA_LIMITED], 'a badge tap')
      assert.equal(chain.calls(), reads, 'nothing was read over the limit')
      clock += 61_000
      assert.notEqual((await rpcReads(LIMIT)).status, 429)
      const readsThen = chain.calls()
      const old = await seekerOf()
      assert.deepEqual([old.status, (await json(old)).message], [429, SOLANA_LIMITED], 'past the kept minute')
      assert.equal(chain.calls(), readsThen, 'nothing was read over the limit')
    } finally {
      server.close()
    }
  })
})

describe('Lunko Edge · wallet checks', () => {
  let clock = Date.parse('2026-12-13T10:00:00Z')

  async function start(env: Record<string, string> = {}) {
    const chain = fakeMainnet()
    // The client address comes from x-real-ip, so a test can play several networks.
    const config = loadConfig({ RATE_LIMIT_PER_MINUTE: '100000', RPC_MAINNET_URL: MAINNET, TRUST_PROXY: '1', ...env })
    const app = createEdgeApp(config, {
      fetchImpl: chain.fetchImpl,
      log: () => undefined,
      names: new MemoryNameStore(),
      now: () => clock,
      wallets: new MemoryWalletStore(() => clock),
    })
    const server = createServer((req, res) => void app.handle(req, res))
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
    const send = (path: string, body: unknown, ip = '198.51.100.7') =>
      fetch(`${base}${path}`, {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', 'x-real-ip': ip },
        method: 'POST',
      })
    const challenge = async () => (await json(await send('/auth/challenge', {}))).nonce as string
    const claim = async (device: Keys, handle: string) => {
      const nonce = await challenge()
      const signature = signWith(device, SIGNED_MESSAGE.nameClaim(handle, nonce)).toString('hex')
      return send('/names', { handle, nonce, publicKey: device.hex, signature })
    }
    const bind = async (device: Keys, wallet: Keys) => {
      const signIn = (await json(await send('/wallet/challenge', {}))) as WalletChallenge
      const message = Buffer.from(signInMessageText(signIn, wallet.address), 'utf8')
      return send('/wallet/bind', {
        publicKey: device.hex,
        signature: signWith(device, SIGNED_MESSAGE.walletBind(wallet.address, signIn.nonce)).toString('hex'),
        wallet: {
          address: wallet.address,
          message: message.toString('base64'),
          signature: signWith(wallet, message.toString('utf8')).toString('base64'),
        },
      })
    }
    /** A check signed with the device key over a fresh challenge, as the app sends it. */
    const signedCheck = async (device: Keys, handle: string, address: string) => {
      const nonce = await challenge()
      const signature = signWith(device, SIGNED_MESSAGE.walletCheck(handle, address, nonce)).toString('hex')
      return { handle, address, nonce, publicKey: device.hex, signature }
    }
    return { bind, claim, send, signedCheck, close: () => server.close() }
  }

  it('answers a check signed by an account with a @name, once per challenge', async () => {
    const edge = await start()
    try {
      const olena = newKeys()
      const wallet = newKeys()
      const payer = newKeys()
      assert.equal((await edge.claim(olena, 'olena_k')).status, 201)
      assert.equal((await edge.bind(olena, wallet)).status, 200)
      assert.equal((await edge.claim(payer, 'pavlo_m')).status, 201)
      const body = await edge.signedCheck(payer, 'olena_k', wallet.address)
      assert.deepEqual(await json(await edge.send('/names/wallet', body)), { bound: true, handle: 'olena_k' })
      const replay = await edge.send('/names/wallet', body)
      assert.equal(replay.status, 409)
      assert.equal((await json(replay)).error, 'nonce_used')
      // A key without a @name, and a signature over another address, get no answer.
      const stranger = await edge.send('/names/wallet', await edge.signedCheck(newKeys(), 'olena_k', wallet.address))
      assert.equal(stranger.status, 403)
      assert.equal((await json(stranger)).error, 'no_name')
      const forged = await edge.signedCheck(payer, 'olena_k', newKeys().address)
      assert.equal((await edge.send('/names/wallet', { ...forged, address: wallet.address })).status, 401)
      // The apps that do not sign it yet still get their answer while the check is open.
      assert.deepEqual(await json(await edge.send('/names/wallet', { handle: 'olena_k', address: wallet.address })), {
        bound: true,
        handle: 'olena_k',
      })
    } finally {
      edge.close()
    }
  })

  it('refuses a check nobody signed while NAME_WALLET_CHECK is signed', async () => {
    const edge = await start({ NAME_WALLET_CHECK: 'signed' })
    try {
      const payer = newKeys()
      assert.equal((await edge.claim(payer, 'pavlo_m')).status, 201)
      const bare = await edge.send('/names/wallet', { handle: 'olena_k', address: newKeys().address })
      assert.equal(bare.status, 401)
      assert.equal((await json(bare)).error, 'signature_required')
      const signed = await edge.signedCheck(payer, 'olena_k', newKeys().address)
      assert.deepEqual(await json(await edge.send('/names/wallet', signed)), { bound: false, handle: 'olena_k' })
    } finally {
      edge.close()
    }
  })

  it('counts wallet checks a UTC day per network, signed or not', async () => {
    const edge = await start()
    try {
      const payer = newKeys()
      assert.equal((await edge.claim(payer, 'pavlo_m')).status, 201)
      const address = newKeys().address
      const ip = '198.51.100.70'
      const ask = (from: string) => edge.send('/names/wallet', { handle: 'olena_k', address }, from)
      for (let n = 0; n < 200; n += 1) assert.equal((await ask(ip)).status, 200, `check ${n}`)
      const refused = await ask(ip)
      assert.equal(refused.status, 429)
      assert.equal((await json(refused)).error, 'rate_limited')
      assert.equal(refused.headers.get('retry-after'), String(secondsToMidnight(clock)))
      const signed = await edge.send('/names/wallet', await edge.signedCheck(payer, 'olena_k', address), ip)
      assert.equal(signed.status, 429, 'a signed check counts in the same network')
      assert.equal((await ask('198.51.100.71')).status, 200, 'the next address counts on its own')
      clock += 86_400_000
      assert.equal((await ask(ip)).status, 200, 'a new day, a new count')
    } finally {
      edge.close()
    }
  })
})
