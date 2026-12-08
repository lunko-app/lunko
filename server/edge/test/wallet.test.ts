import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto'
import { describe, it } from 'node:test'

import { getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, type Address } from '@solana/addresses'

import type { Fetch } from '../src/coingecko.ts'
import { HttpError } from '../src/http.ts'
import {
  createWalletChallenge,
  checkWalletNonce,
  signInMessageText,
  verifyWalletSignIn,
  WALLET_NONCE_TTL_SECONDS,
  type SignInSite,
} from '../src/siws.ts'
import {
  findGenesisTokens,
  holdsToken,
  isGenesisTokenMint,
  primarySkrName,
  SGT_GROUP,
  SolanaReader,
  TOKEN_2022_PROGRAM,
} from '../src/solana-identity.ts'
import { SPENT_GRACE_MS } from '../src/reservations.ts'
import { MemoryWalletStore } from '../src/wallets.ts'

const SECRET = Buffer.alloc(32, 7)
const SITE: SignInSite = { domain: 'lunko.app', uri: 'https://lunko.app' }
const NOW = Date.parse('2026-12-06T10:00:00Z')
const decoder = getAddressDecoder()
const encoder = getAddressEncoder()

interface Wallet {
  address: string
  privateKey: KeyObject
}

function newWallet(): Wallet {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32)
  return { address: decoder.decode(raw), privateKey }
}

function signText(wallet: Wallet, text: string) {
  const message = Buffer.from(text, 'utf8')
  return {
    address: wallet.address,
    message: message.toString('base64'),
    signature: sign(null, message, wallet.privateKey).toString('base64'),
  }
}

function rejects(run: () => unknown, code: string) {
  assert.throws(run, (error: unknown) => error instanceof HttpError && error.code === code)
}

describe('wallet sign-in (SIWS)', () => {
  it('builds the wallet-standard text with every field Edge issued', () => {
    const challenge = createWalletChallenge(SECRET, SITE, NOW)
    assert.equal(challenge.chainId, 'solana:mainnet')
    assert.equal(challenge.issuedAt, '2026-12-06T10:00:00.000Z')
    assert.equal(challenge.expirationTime, '2026-12-06T10:10:00.000Z')
    // Letters and digits only, as the SIWS format asks of a nonce.
    assert.match(challenge.nonce, /^\d{10}[0-9a-f]{64}$/)
    // The same layout as createSignInMessageText of @solana/wallet-standard-util for these fields.
    assert.equal(
      signInMessageText(challenge, '11111111111111111111111111111111'),
      [
        'lunko.app wants you to sign in with your Solana account:',
        '11111111111111111111111111111111',
        '',
        'Link this wallet to your LUNKO account.',
        '',
        'URI: https://lunko.app',
        'Version: 1',
        'Chain ID: solana:mainnet',
        `Nonce: ${challenge.nonce}`,
        'Issued At: 2026-12-06T10:00:00.000Z',
        'Expiration Time: 2026-12-06T10:10:00.000Z',
      ].join('\n'),
    )
  })

  it('accepts the exact text signed by the address it names', () => {
    const wallet = newWallet()
    const challenge = createWalletChallenge(SECRET, SITE, NOW)
    const result = verifyWalletSignIn(
      signText(wallet, signInMessageText(challenge, wallet.address)),
      SECRET,
      SITE,
      NOW + 60_000,
    )
    assert.equal(result.address, wallet.address)
    assert.equal(result.nonce, challenge.nonce)
    assert.equal(result.nonceExpiresAt, NOW + WALLET_NONCE_TTL_SECONDS * 1000)
  })

  it('refuses a signature by another wallet, a changed text, another network or another site', () => {
    const wallet = newWallet()
    const other = newWallet()
    const challenge = createWalletChallenge(SECRET, SITE, NOW)
    const text = signInMessageText(challenge, wallet.address)

    const signedByOther = { ...signText(other, text), address: wallet.address }
    rejects(() => verifyWalletSignIn(signedByOther, SECRET, SITE, NOW), 'invalid_signature')

    rejects(
      () => verifyWalletSignIn(signText(wallet, text.replace('solana:mainnet', 'solana:devnet')), SECRET, SITE, NOW),
      'invalid_sign_in',
    )
    rejects(() => verifyWalletSignIn(signText(wallet, `${text}\nRequest ID: 1`), SECRET, SITE, NOW), 'invalid_sign_in')
    rejects(
      () =>
        verifyWalletSignIn(
          signText(wallet, text),
          SECRET,
          { domain: 'evil.example', uri: 'https://evil.example' },
          NOW,
        ),
      'invalid_sign_in',
    )
    // The text names one address; a sign-in presented for another fails even with a valid signature.
    rejects(
      () => verifyWalletSignIn({ ...signText(wallet, text), address: other.address }, SECRET, SITE, NOW),
      'invalid_sign_in',
    )
  })

  it('refuses a nonce from another server and an expired one', () => {
    const wallet = newWallet()
    const foreign = createWalletChallenge(Buffer.alloc(32, 9), SITE, NOW)
    rejects(
      () => verifyWalletSignIn(signText(wallet, signInMessageText(foreign, wallet.address)), SECRET, SITE, NOW),
      'invalid_nonce',
    )

    const challenge = createWalletChallenge(SECRET, SITE, NOW)
    const late = NOW + (WALLET_NONCE_TTL_SECONDS + 1) * 1000
    rejects(
      () => verifyWalletSignIn(signText(wallet, signInMessageText(challenge, wallet.address)), SECRET, SITE, late),
      'expired_nonce',
    )
    rejects(() => checkWalletNonce('1234', SECRET, NOW), 'invalid_nonce')
  })
})

// --- Solana mainnet facts, against a fake RPC ---

type Accounts = Map<string, { owner: string; data: Buffer }>

function fakeRpc(accounts: Accounts, tokenAccounts: { mint: string; amount: string }[] = []): Fetch {
  return (async (_url: string | URL | Request, init?: RequestInit) => {
    const { method, params } = JSON.parse(String(init?.body)) as { method: string; params: unknown[] }
    const view = (address: string) => {
      const account = accounts.get(address)
      return account ? { data: [account.data.toString('base64'), 'base64'], owner: account.owner } : null
    }
    let result: unknown
    if (method === 'getAccountInfo') result = { value: view(params[0] as string) }
    else if (method === 'getMultipleAccounts') result = { value: (params[0] as string[]).map(view) }
    else if (method === 'getTokenAccountsByOwner') {
      const filter = params[1] as { mint?: string }
      result = {
        value: tokenAccounts
          .filter((item) => !filter.mint || item.mint === filter.mint)
          .map((item) => ({
            account: { data: { parsed: { info: { mint: item.mint, tokenAmount: { amount: item.amount } } } } },
          })),
      }
    } else throw new Error(`unexpected ${method}`)
    return new Response(JSON.stringify({ id: 1, jsonrpc: '2.0', result }), { status: 200 })
  }) as Fetch
}

function tlv(type: number, body: Buffer): Buffer {
  const header = Buffer.alloc(4)
  header.writeUInt16LE(type, 0)
  header.writeUInt16LE(body.length, 2)
  return Buffer.concat([header, body])
}

function mintData({ group = SGT_GROUP, metadata = SGT_GROUP, accountType = 1 } = {}): Buffer {
  const base = Buffer.alloc(166)
  base[165] = accountType
  const member = Buffer.alloc(8)
  member.writeBigUInt64LE(42n)
  return Buffer.concat([
    base,
    tlv(18, Buffer.concat([Buffer.alloc(32, 1), Buffer.from(encoder.encode(metadata as Address))])),
    tlv(23, Buffer.concat([Buffer.alloc(32, 2), Buffer.from(encoder.encode(group as Address)), member])),
  ])
}

describe('Seeker Genesis Token', () => {
  const other = newWallet().address

  it('recognises a mint in the SGT group only', () => {
    assert.equal(isGenesisTokenMint(mintData()), true)
    assert.equal(isGenesisTokenMint(mintData({ group: other })), false)
    assert.equal(isGenesisTokenMint(mintData({ metadata: other })), false)
    assert.equal(isGenesisTokenMint(mintData({ accountType: 2 })), false)
    assert.equal(isGenesisTokenMint(Buffer.alloc(100)), false)
  })

  it('finds the Genesis Token among held Token-2022 mints and ignores empty accounts', async () => {
    const sgt = newWallet().address
    const fake = newWallet().address
    const empty = newWallet().address
    const accounts: Accounts = new Map([
      [sgt, { data: mintData(), owner: TOKEN_2022_PROGRAM }],
      [fake, { data: mintData({ group: other }), owner: TOKEN_2022_PROGRAM }],
      [empty, { data: mintData(), owner: TOKEN_2022_PROGRAM }],
    ])
    const reader = new SolanaReader(
      'https://rpc.invalid',
      fakeRpc(accounts, [
        { amount: '1', mint: sgt },
        { amount: '1', mint: fake },
        { amount: '0', mint: empty },
      ]),
    )
    assert.deepEqual(await findGenesisTokens(reader, other), [sgt])
    assert.equal(await holdsToken(reader, other, sgt), true)
    assert.equal(await holdsToken(reader, other, empty), false)
  })
})

describe('primary .skr name', () => {
  const TLD_HOUSE = 'TLDHkysf5pCnKsVA4gXpNvmy7psXLPEu4LAdDJthT9S' as Address
  const ANS = 'ALTNSZ46uaAUU7XUV6awvdorLGqAsPwa9shm7h4uP2FK' as Address
  const SKR_PARENT = 'F3A8kuikEiu6k2399oSJ1PWfcJYDHqpwoQ2e8psSDNuF'

  function lengthPrefixed(text: string): Buffer {
    const bytes = Buffer.from(text, 'utf8')
    const length = Buffer.alloc(4)
    length.writeUInt32LE(bytes.length)
    return Buffer.concat([length, bytes])
  }

  async function chain(wallet: string, { owner = wallet, expiresAt = 0n, tld = '.skr' } = {}) {
    const [nameAccount] = await getProgramDerivedAddress({
      programAddress: ANS,
      seeds: [
        createHash('sha256').update('ALT Name Servicealice').digest(),
        new Uint8Array(32),
        encoder.encode(SKR_PARENT as Address),
      ],
    })
    const [mainDomain] = await getProgramDerivedAddress({
      programAddress: TLD_HOUSE,
      seeds: ['main_domain', encoder.encode(wallet as Address)],
    })
    const main = Buffer.concat([
      Buffer.from([109, 239, 227, 199, 98, 226, 66, 175]),
      Buffer.from(encoder.encode(nameAccount)),
      lengthPrefixed(tld),
      lengthPrefixed('alice'),
    ])
    const record = Buffer.alloc(200)
    Buffer.from(encoder.encode(SKR_PARENT as Address)).copy(record, 8)
    Buffer.from(encoder.encode(owner as Address)).copy(record, 40)
    record.writeBigUInt64LE(expiresAt, 104)
    return new Map([
      [mainDomain, { data: main, owner: TLD_HOUSE }],
      [nameAccount, { data: record, owner: ANS }],
    ])
  }

  const now = Math.floor(NOW / 1000)

  it('returns the name the wallet picked while the wallet still owns it', async () => {
    const wallet = newWallet().address
    const reader = new SolanaReader('https://rpc.invalid', fakeRpc(await chain(wallet)))
    assert.equal(await primarySkrName(reader, wallet, now), 'alice.skr')
  })

  it('returns nothing when the name moved, expired, belongs to another TLD or was never picked', async () => {
    const wallet = newWallet().address
    const moved = new SolanaReader('https://rpc.invalid', fakeRpc(await chain(wallet, { owner: newWallet().address })))
    assert.equal(await primarySkrName(moved, wallet, now), null)
    const expired = new SolanaReader(
      'https://rpc.invalid',
      fakeRpc(await chain(wallet, { expiresAt: BigInt(now - 1) })),
    )
    assert.equal(await primarySkrName(expired, wallet, now), null)
    const otherTld = new SolanaReader('https://rpc.invalid', fakeRpc(await chain(wallet, { tld: '.abc' })))
    assert.equal(await primarySkrName(otherTld, wallet, now), null)
    const none = new SolanaReader('https://rpc.invalid', fakeRpc(new Map()))
    assert.equal(await primarySkrName(none, wallet, now), null)
  })
})

describe('wallet bindings', () => {
  it('spends a sign-in nonce once', async () => {
    const store = new MemoryWalletStore(() => NOW)
    assert.equal(await store.spendNonce('n1', NOW + 1000), true)
    assert.equal(await store.spendNonce('n1', NOW + 1000), false)
  })

  it('keeps a spent nonce five minutes past its expiry, by its own clock: a replay at that instant fails', async () => {
    let clock = NOW
    const store = new MemoryWalletStore(() => clock)
    const expiresAt = NOW + 1000
    assert.equal(await store.spendNonce('n2', expiresAt), true)
    clock = expiresAt
    assert.equal(await store.spendNonce('n2', expiresAt), false, 'at the instant it expires')
    clock = expiresAt + SPENT_GRACE_MS - 1
    assert.equal(await store.spendNonce('n2', expiresAt), false, 'within the five minutes after')
    clock = expiresAt + SPENT_GRACE_MS + 1
    assert.equal(await store.spendNonce('n3', expiresAt + SPENT_GRACE_MS + 60_000), true)
    assert.equal(await store.spendNonce('n2', expiresAt), true, 'forgotten once the five minutes are over')
  })

  it('keeps the badge for the same address, clears it for another, and gives one mint to one account', async () => {
    const store = new MemoryWalletStore(() => NOW)
    await store.bind('alice', 'A1')
    assert.equal(await store.showBadge('alice', 'MINT'), 'shown')
    assert.equal((await store.bind('alice', 'A1')).sgtMint, 'MINT')
    await store.bind('bob', 'A1')
    assert.equal(await store.showBadge('bob', 'MINT'), 'mint_in_use')
    assert.equal(await store.showBadge('carol', 'MINT'), 'no_binding')
    assert.equal((await store.bind('alice', 'A2')).sgtMint, null)
    assert.equal(await store.showBadge('bob', 'MINT'), 'shown')
    await store.hideBadge('bob')
    assert.equal((await store.get('bob'))?.sgtMint, null)
    assert.equal(await store.unbind('bob'), true)
    assert.equal(await store.get('bob'), null)
  })
})
