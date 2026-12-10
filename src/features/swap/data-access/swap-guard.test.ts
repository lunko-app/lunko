import { describe, expect, it, jest } from '@jest/globals'
import {
  AccountRole,
  address,
  appendTransactionMessageInstruction,
  blockhash,
  compileTransaction,
  createTransactionMessage,
  getAddressEncoder,
  getBase64Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getU32Encoder,
  getU64Encoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
} from '@solana/kit'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'

import type { SwapOrder } from './swap-edge'
import { checkSwapOrder, gateSwap, keepLastCheck, type SwapCheck, writableStatic } from './swap-guard'

jest.mock('@/features/cluster/data-access/create-solana-client', () => ({}))

// The provider's transaction is simulated before the wallet opens. These tests feed the guard a real
// compiled transaction and simulations that do something other than the screen showed: each must
// keep the wallet closed.

const WALLET = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const USDC_ACCOUNT = '6P4tvbzRY6Bh3MiWDHuLqyHywovsRwRpfskPvyeSoHsz'
const STOCK_ACCOUNT = '3MsJXVvievxAbsMsaT6TS4i6oMitD9jazucuq3X234tC'
const BONK_ACCOUNT = '6mK4Pxs6GhwnessH7CvPivqDYauiHZmAdbEFDpXFk9zt'
const POOL = '8sLbNZoA1cfnvMJLPfp98ZLAnFSYCFApfJKMbiXNLwxj'
const STRANGER = 'CbTCXA1r93p8p1v8Uhp6Ufoe15FwsmzimWY8AG3TbyxR'
const DFLOW = 'DF1ow4tspfHX9JwWJsAb9epbkA8hmpSEAtxXy1V27QBH'
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const SYSTEM = '11111111111111111111111111111111'
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const STOCK = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'

const WIRE = getBase64EncodedWireTransaction(
  compileTransaction(
    pipe(
      createTransactionMessage({ version: 0 }),
      (message) => setTransactionMessageFeePayer(address(WALLET), message),
      (message) =>
        setTransactionMessageLifetimeUsingBlockhash(
          { blockhash: blockhash('EkSnNWid2cvwEVnVx9aBqawnmiCNiDgp3gUdkDPTKN1N'), lastValidBlockHeight: 100n },
          message,
        ),
      (message) =>
        appendTransactionMessageInstruction(
          {
            accounts: [
              { address: address(USDC_ACCOUNT), role: AccountRole.WRITABLE },
              { address: address(STOCK_ACCOUNT), role: AccountRole.WRITABLE },
              { address: address(BONK_ACCOUNT), role: AccountRole.WRITABLE },
              { address: address(POOL), role: AccountRole.WRITABLE },
              { address: address(TOKEN_PROGRAM), role: AccountRole.READONLY },
            ],
            data: new Uint8Array([1]),
            programAddress: address(DFLOW),
          },
          message,
        ),
    ),
  ),
)
const KEYS: string[] = getCompiledTransactionMessageDecoder().decode(
  getTransactionDecoder().decode(getBase64Encoder().encode(WIRE)).messageBytes,
).staticAccounts

function order(overrides: Partial<SwapOrder> = {}): SwapOrder {
  return {
    asOf: '2026-12-07T01:00:00.000Z',
    contextSlot: 1,
    execution: 'sync',
    inAmount: 5_000_000n,
    inputMint: USDC,
    lastValidBlockHeight: 100,
    minOutAmount: 3_591_398n,
    outAmount: 3_609_445n,
    outputMint: STOCK,
    priceImpactPct: 0,
    priorityFeeLamports: 1_666n,
    slippageBps: 50,
    stock: { provider: 'xstocks', ticker: 'NVDA' },
    submit: 'rpc',
    transaction: WIRE,
    uiMultiplier: null,
    venues: [],
    ...overrides,
  }
}

function tokenData({ delegate = null, owner = WALLET }: { delegate?: string | null; owner?: string } = {}) {
  const data = new Uint8Array(165)
  const key = getAddressEncoder()
  data.set(key.encode(address(USDC)), 0)
  data.set(key.encode(address(owner)), 32)
  if (delegate) {
    data.set(getU32Encoder().encode(1), 72)
    data.set(key.encode(address(delegate)), 76)
    data.set(getU64Encoder().encode(5_000_000n), 121)
  }
  data[108] = 1
  return getBase64Decoder().decode(data)
}

interface Scene {
  err?: unknown
  logs?: string[]
  /** Lamports before and after, by key. */
  lamports?: Record<string, [bigint, bigint]>
  /** Token amounts before and after (null: no account), by key; `owner: null` leaves the owner out. */
  tokens?: Record<string, { mint: string; owner?: string | null; before: bigint | null; after: bigint | null }>
  fee?: bigint
  walletOwner?: string
  usdcDelegate?: string | null
  usdcDelegateBefore?: string | null
  dropTokenBalances?: boolean
  loadedWritable?: string[]
}

/** The honest swap: 5 USDC out, 3.609445 of the stock in, a new account for it, the fee. */
function honest(): Scene {
  return {
    fee: 6_666n,
    lamports: {
      [STOCK_ACCOUNT]: [0n, 1_559_560n],
      [WALLET]: [1_000_000_000n, 1_000_000_000n - 6_666n - 1_559_560n],
    },
    tokens: {
      [BONK_ACCOUNT]: { after: 1_000n, before: 1_000n, mint: BONK },
      [STOCK_ACCOUNT]: { after: 3_609_445n, before: null, mint: STOCK },
      [USDC_ACCOUNT]: { after: 15_000_000n, before: 20_000_000n, mint: USDC },
    },
  }
}

function fakeClient(scene: Scene) {
  const keys = [...KEYS, ...(scene.loadedWritable ?? [])]
  const lamports = (key: string, at: 0 | 1) =>
    scene.lamports?.[key]?.[at] ?? (key === WALLET ? 1_000_000_000n : 2_039_280n)
  const tokenRows = (at: 'before' | 'after') =>
    Object.entries(scene.tokens ?? {})
      .filter(([, row]) => row[at] !== null)
      .map(([key, row]) => ({
        accountIndex: keys.indexOf(key),
        mint: row.mint,
        ...(row.owner === null ? {} : { owner: row.owner ?? WALLET }),
        uiTokenAmount: { amount: String(row[at]) },
      }))
  const calls = { earlier: 0, simulated: [] as unknown[] }
  const accountAfter = (key: string) => {
    if (key === WALLET) return { data: ['', 'base64'], owner: scene.walletOwner ?? SYSTEM }
    if (key === USDC_ACCOUNT)
      return { data: [tokenData({ delegate: scene.usdcDelegate ?? null }), 'base64'], owner: TOKEN_PROGRAM }
    if (key in (scene.tokens ?? {})) return { data: [tokenData(), 'base64'], owner: TOKEN_PROGRAM }
    return { data: ['', 'base64'], owner: DFLOW }
  }
  const client = {
    rpc: {
      getMultipleAccounts: (wanted: string[]) => ({
        send: async () => {
          calls.earlier += 1
          return {
            value: wanted.map((key) =>
              key === USDC_ACCOUNT
                ? { data: [tokenData({ delegate: scene.usdcDelegateBefore ?? null }), 'base64'], owner: TOKEN_PROGRAM }
                : null,
            ),
          }
        },
      }),
      simulateTransaction: (wire: string, config: { accounts: { addresses: string[] } }) => ({
        send: async () => {
          calls.simulated.push(config)
          return {
            value: {
              accounts: config.accounts.addresses.map(accountAfter),
              err: scene.err ?? null,
              fee: scene.fee ?? 5_000n,
              loadedAddresses: { readonly: [], writable: scene.loadedWritable ?? [] },
              logs: scene.logs ?? [],
              postBalances: keys.map((key) => lamports(key, 1)),
              postTokenBalances: scene.dropTokenBalances ? null : tokenRows('after'),
              preBalances: keys.map((key) => lamports(key, 0)),
              preTokenBalances: scene.dropTokenBalances ? null : tokenRows('before'),
            },
          }
        },
      }),
    },
  }
  return { calls, client: client as unknown as SolanaClient }
}

describe('writableStatic', () => {
  it('lists the wallet and the writable accounts, not the programs', () => {
    expect(
      new Set(
        writableStatic(
          getCompiledTransactionMessageDecoder().decode(
            getTransactionDecoder().decode(getBase64Encoder().encode(WIRE)).messageBytes,
          ),
        ),
      ),
    ).toEqual(new Set([WALLET, USDC_ACCOUNT, STOCK_ACCOUNT, BONK_ACCOUNT, POOL]))
  })
})

describe('checkSwapOrder', () => {
  it('passes the honest swap with both fees from the simulation', async () => {
    const { calls, client } = fakeClient(honest())
    await expect(checkSwapOrder(client, order(), address(WALLET))).resolves.toEqual({
      fee: 6_666n,
      newAccountFee: 1_559_560n,
      ok: true,
    })
    expect(calls.simulated[0]).toMatchObject({ replaceRecentBlockhash: true, sigVerify: false })
  })

  it('stops a transaction that also takes another token of the wallet', async () => {
    const scene = honest()
    scene.tokens = { ...scene.tokens, [BONK_ACCOUNT]: { after: 0n, before: 1_000n, mint: BONK } }
    const { client } = fakeClient(scene)
    await expect(checkSwapOrder(client, order(), address(WALLET))).resolves.toEqual({ ok: false, problem: 'mismatch' })
  })

  it('stops a transaction that sends extra SOL away', async () => {
    const scene = honest()
    scene.lamports = { ...scene.lamports, [WALLET]: [1_000_000_000n, 900_000_000n] }
    const { client } = fakeClient(scene)
    await expect(checkSwapOrder(client, order(), address(WALLET))).resolves.toEqual({ ok: false, problem: 'mismatch' })
  })

  it('stops a transaction that hands the wallet to another program', async () => {
    const { client } = fakeClient({ ...honest(), walletOwner: DFLOW })
    await expect(checkSwapOrder(client, order(), address(WALLET))).resolves.toEqual({ ok: false, problem: 'mismatch' })
  })

  it('stops a transaction that gives someone a right to spend the wallet’s tokens', async () => {
    const { client } = fakeClient({ ...honest(), usdcDelegate: STRANGER })
    await expect(checkSwapOrder(client, order(), address(WALLET))).resolves.toEqual({ ok: false, problem: 'mismatch' })
  })

  it('keeps a delegate the wallet had before the swap', async () => {
    const { calls, client } = fakeClient({ ...honest(), usdcDelegate: STRANGER, usdcDelegateBefore: STRANGER })
    await expect(checkSwapOrder(client, order(), address(WALLET))).resolves.toMatchObject({ ok: true })
    expect(calls.earlier).toBe(1)
  })

  it('says when the wallet lacks funds and when the network would refuse', async () => {
    const short = fakeClient({
      err: { InstructionError: [0, { Custom: 1 }] },
      logs: ['Program log: Error: insufficient funds'],
    })
    await expect(checkSwapOrder(short.client, order(), address(WALLET))).resolves.toEqual({
      ok: false,
      problem: 'notEnough',
    })
    const refused = fakeClient({ err: { InstructionError: [0, { Custom: 6001 }] } })
    await expect(checkSwapOrder(refused.client, order(), address(WALLET))).resolves.toEqual({
      ok: false,
      problem: 'wouldFail',
    })
  })

  it('says the wallet lacks SOL when the network cannot take the fee from it', async () => {
    // A wallet with no SOL: mainnet answers InvalidAccountForFee (seen live), or AccountNotFound for a
    // wallet that never held any. "Try another amount" would be the wrong advice for both.
    for (const err of ['InvalidAccountForFee', 'AccountNotFound']) {
      const empty = fakeClient({ err })
      await expect(checkSwapOrder(empty.client, order(), address(WALLET))).resolves.toEqual({
        ok: false,
        problem: 'notEnough',
      })
    }
    // A program the route needs is missing: the network refuses, the wallet is not short.
    const noProgram = fakeClient({ err: 'ProgramAccountNotFound' })
    await expect(checkSwapOrder(noProgram.client, order(), address(WALLET))).resolves.toEqual({
      ok: false,
      problem: 'wouldFail',
    })
  })

  it('does not pass what it cannot read', async () => {
    const missing = fakeClient({ ...honest(), dropTokenBalances: true })
    await expect(checkSwapOrder(missing.client, order(), address(WALLET))).resolves.toEqual({
      ok: false,
      problem: 'unverifiable',
    })
    const hidden = fakeClient({
      ...honest(),
      loadedWritable: [STRANGER],
      tokens: { ...honest().tokens, [STRANGER]: { after: 0n, before: 0n, mint: USDC } },
    })
    await expect(checkSwapOrder(hidden.client, order(), address(WALLET))).resolves.toEqual({
      ok: false,
      problem: 'unverifiable',
    })
    await expect(checkSwapOrder(missing.client, order(), address(STRANGER))).resolves.toEqual({
      ok: false,
      problem: 'unverifiable',
    })
  })

  it('does not pass token rows that leave out whose they are', async () => {
    // Another token of the wallet emptied, in an order that settles later: without owners no row is
    // the wallet's, so the check would see nothing move.
    const scene = honest()
    scene.tokens = {
      ...scene.tokens,
      [BONK_ACCOUNT]: { after: 0n, before: 1_000n, mint: BONK, owner: null },
      [USDC_ACCOUNT]: { after: 15_000_000n, before: 20_000_000n, mint: USDC, owner: null },
    }
    const { client } = fakeClient(scene)
    await expect(checkSwapOrder(client, order({ execution: 'async' }), address(WALLET))).resolves.toEqual({
      ok: false,
      problem: 'unverifiable',
    })
  })

  it('stops SOL parked in a new token account of the wallet as the fee for opening it', async () => {
    const scene = honest()
    scene.lamports = {
      [STOCK_ACCOUNT]: [0n, 1_559_560n + 1_000_000_000n],
      [WALLET]: [2_000_000_000n, 2_000_000_000n - 6_666n - 1_559_560n - 1_000_000_000n],
    }
    const { client } = fakeClient(scene)
    await expect(checkSwapOrder(client, order(), address(WALLET))).resolves.toEqual({ ok: false, problem: 'mismatch' })
  })
})

describe('gateSwap: a changed or tampered order never gets to the wallet', () => {
  const shownCheck = { fee: 6_666n, newAccountFee: 1_559_560n }

  it('signs the order on screen while it is fresh and checks out', async () => {
    const { client } = fakeClient(honest())
    const fetchFresh = jest.fn(async () => order())
    const gate = await gateSwap({
      client,
      fetchFresh,
      shown: order(),
      shownCheck,
      stale: false,
      wallet: address(WALLET),
    })
    expect(gate).toEqual({ kind: 'sign', order: order() })
    expect(fetchFresh).not.toHaveBeenCalled()
  })

  it('asks for a fresh order when the shown one is old, and signs it when it is no worse', async () => {
    const { client } = fakeClient(honest())
    const fresh = order({ minOutAmount: 3_600_000n })
    const gate = await gateSwap({
      client,
      fetchFresh: async () => fresh,
      shown: order(),
      shownCheck,
      stale: true,
      wallet: address(WALLET),
    })
    expect(gate).toEqual({ kind: 'sign', order: fresh })
  })

  it('shows new terms first when "At least" drops or a fee grows', async () => {
    const { client } = fakeClient(honest())
    const worse = order({ minOutAmount: 3_500_000n })
    const lower = await gateSwap({
      client,
      fetchFresh: async () => worse,
      shown: order(),
      shownCheck,
      stale: true,
      wallet: address(WALLET),
    })
    expect(lower).toMatchObject({ kind: 'changed', order: worse })
    const dearer = await gateSwap({
      client,
      fetchFresh: async () => order(),
      shown: order(),
      shownCheck: { fee: 5_000n, newAccountFee: 1_559_560n },
      stale: false,
      wallet: address(WALLET),
    })
    expect(dearer).toMatchObject({ check: { fee: 6_666n, ok: true }, kind: 'changed' })
    const newAccount = await gateSwap({
      client,
      fetchFresh: async () => order(),
      shown: order(),
      shownCheck: { fee: 6_666n, newAccountFee: 0n },
      stale: false,
      wallet: address(WALLET),
    })
    expect(newAccount.kind).toBe('changed')
  })

  it('keeps the wallet closed for a tampered order', async () => {
    const scene = honest()
    scene.tokens = {
      ...scene.tokens,
      [STOCK_ACCOUNT]: { after: 3_609_445n, before: null, mint: STOCK, owner: STRANGER },
    }
    const { client } = fakeClient(scene)
    const gate = await gateSwap({
      client,
      fetchFresh: async () => order(),
      shown: order(),
      shownCheck,
      stale: false,
      wallet: address(WALLET),
    })
    expect(gate).toEqual({ kind: 'blocked', problem: 'mismatch' })
  })

  it('keeps the wallet closed when the fresh order is for another amount', async () => {
    const { client } = fakeClient(honest())
    const gate = await gateSwap({
      client,
      fetchFresh: async () => order({ inAmount: 6_000_000n }),
      shown: order(),
      shownCheck,
      stale: true,
      wallet: address(WALLET),
    })
    expect(gate).toEqual({ kind: 'blocked', problem: 'mismatch' })
  })
})

describe('the facts kept while the next order is simulated', () => {
  const last: SwapCheck = { fee: 6_666n, newAccountFee: 1_559_560n, ok: true }
  const ofWallet = { queryKey: ['swap-check', 'transaction', WALLET] }

  it('keeps the last facts of the same wallet', () => {
    expect(keepLastCheck(WALLET)(last, ofWallet)).toBe(last)
  })

  it('never shows one wallet’s facts to another wallet or with none connected', () => {
    expect(keepLastCheck(STRANGER)(last, ofWallet)).toBeUndefined()
    expect(keepLastCheck(null)(last, ofWallet)).toBeUndefined()
    expect(keepLastCheck(WALLET)(last, undefined)).toBeUndefined()
  })
})
