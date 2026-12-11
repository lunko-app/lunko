// Mia's refund rules (refund.ts), one test per rule, against a fake chain. The transaction she would
// send is decoded and its signature checked, so what goes out is exactly what the rules say.

import assert from 'node:assert/strict'
import { createHmac, generateKeyPairSync, type KeyObject, randomBytes, verify } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

import {
  type Address,
  getBase64Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  type TransactionSigner,
} from '@solana/kit'

import { base58, newRequest, PAY_MINTS, type PayCurrency, type PayRequestFields } from '../pay-request.ts'
import {
  associatedTokenAccount,
  createRefunder,
  DEFAULT_RULES,
  ledgerSecret,
  type PaidTransaction,
  refundFee,
  RefundLedger,
  type RefundRules,
  RequestBook,
  type Rpc,
  RpcAnswerError,
  rulesFromEnv,
  walletSigner,
} from '../refund.ts'

const SYSTEM_PROGRAM = '11111111111111111111111111111111'
const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA'
const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'
const COMPUTE_BUDGET_PROGRAM = 'ComputeBudget111111111111111111111111111111'
const DAY = 24 * 60 * 60 * 1000
const NOON = Date.parse('2026-12-07T12:00:00Z')
const LAST_VALID = 1_000
/** Finalized trails the tip by this many blocks, as on mainnet (about 32 slots). */
const FINALITY_LAG = 32
/** Slots run ahead of block heights: skipped slots make no block. */
const SLOTS_AHEAD = 50_000
const BLOCKHASH = base58(randomBytes(32))
const SECRET = randomBytes(32)

const randomAddress = () => base58(randomBytes(32))
const randomSignature = () => base58(randomBytes(64))

const dir = mkdtempSync(join(tmpdir(), 'mia-refund-'))
after(() => rmSync(dir, { force: true, recursive: true }))
let files = 0
const freshPath = (name: string) => join(dir, `${name}-${(files += 1)}.jsonl`)

interface Wallet {
  address: string
  publicKey: KeyObject
  signer: TransactionSigner
}

async function newWallet(): Promise<Wallet> {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const signer = await walletSigner(privateKey.export({ format: 'der', type: 'pkcs8' }).toString('hex'))
  return { address: signer.address, publicKey, signer }
}

function requestTo(recipient: string, currency: PayCurrency = 'SOL'): PayRequestFields {
  return newRequest({
    amount: currency === 'SOL' ? '0.001' : currency === 'SKR' ? '10' : '0.1',
    cluster: 'mainnet-beta',
    currency,
    expiresAt: new Date(NOON + DAY).toISOString(),
    handle: 'mia_demo',
    recipient,
  })
}

// ---------------------------------------------------------------------------------------------
// Payments as getTransaction (jsonParsed) shows them

interface SolTransfer {
  from: string
  to: string
  lamports: number
}

function solPayment(references: string[], transfers: SolTransfer[], options: { err?: unknown } = {}): PaidTransaction {
  const keys: string[] = []
  const add = (key: string) => {
    if (!keys.includes(key)) keys.push(key)
  }
  for (const transfer of transfers) {
    add(transfer.from)
    add(transfer.to)
  }
  add(SYSTEM_PROGRAM)
  add(COMPUTE_BUDGET_PROGRAM)
  references.forEach(add)
  const pre = keys.map(() => 5_000_000_000)
  const post = [...pre]
  const move = (key: string, lamports: number) => {
    const index = keys.indexOf(key)
    post[index] = (post[index] ?? 0) + lamports
  }
  for (const transfer of transfers) {
    move(transfer.from, -transfer.lamports)
    move(transfer.to, transfer.lamports)
  }
  return {
    meta: { err: options.err ?? null, postBalances: post, preBalances: pre },
    transaction: {
      message: {
        accountKeys: keys.map((pubkey) => ({ pubkey })),
        instructions: [
          { programId: COMPUTE_BUDGET_PROGRAM },
          ...transfers.map((transfer) => ({
            parsed: {
              info: { destination: transfer.to, lamports: transfer.lamports, source: transfer.from },
              type: 'transfer',
            },
            program: 'system',
            programId: SYSTEM_PROGRAM,
          })),
        ],
      },
    },
  }
}

interface TokenTransfer {
  owner: string
  source: string
  destination: string
  destinationOwner: string
  amount: bigint
}

function tokenPayment(
  request: PayRequestFields,
  transfers: TokenTransfer[],
  options: { programId?: string; knownSource?: boolean } = {},
): PaidTransaction {
  const mint = String(request.mint)
  const keys: string[] = []
  const indexOf = (key: string) => {
    if (!keys.includes(key)) keys.push(key)
    return keys.indexOf(key)
  }
  const pre: NonNullable<PaidTransaction['meta']>['preTokenBalances'] = []
  const post: NonNullable<PaidTransaction['meta']>['postTokenBalances'] = []
  for (const transfer of transfers) {
    indexOf(transfer.owner)
    const source = indexOf(transfer.source)
    const destination = indexOf(transfer.destination)
    if (options.knownSource !== false) {
      pre.push({ accountIndex: source, mint, owner: transfer.owner, uiTokenAmount: { amount: '5000000000' } })
    }
    post.push({
      accountIndex: source,
      mint,
      owner: transfer.owner,
      uiTokenAmount: { amount: String(5_000_000_000n - transfer.amount) },
    })
    pre.push({ accountIndex: destination, mint, owner: transfer.destinationOwner, uiTokenAmount: { amount: '1' } })
    post.push({
      accountIndex: destination,
      mint,
      owner: transfer.destinationOwner,
      uiTokenAmount: { amount: String(1n + transfer.amount) },
    })
  }
  indexOf(mint)
  indexOf(options.programId ?? TOKEN_PROGRAM)
  indexOf(request.reference)
  return {
    meta: { err: null, postTokenBalances: post, preTokenBalances: pre },
    transaction: {
      message: {
        accountKeys: keys.map((pubkey) => ({ pubkey })),
        instructions: transfers.map((transfer) => ({
          parsed: {
            info: {
              authority: transfer.owner,
              destination: transfer.destination,
              mint,
              source: transfer.source,
              tokenAmount: { amount: String(transfer.amount), decimals: 6 },
            },
            type: 'transferChecked',
          },
          program: 'spl-token',
          programId: options.programId ?? TOKEN_PROGRAM,
        })),
      },
    },
  }
}

// ---------------------------------------------------------------------------------------------
// A fake chain behind Lunko Edge

interface Chain {
  balance: bigint
  tokens: Map<string, bigint>
  /** Token accounts that exist (getAccountInfo answers them as owned by the Token program). */
  accounts: Set<string>
  sent: string[]
  calls: string[]
  /**
   * sendTransaction: forwarded; rejected in preflight (-32002, nothing forwarded); forwarded with
   * the answer lost; or forwarded and then answered with another error code (`sendCode`).
   */
  send: 'ok' | 'reject' | 'lost' | 'error'
  sendCode: number | undefined
  /** What the chain then shows: confirmed, failed on chain, or never there. */
  landing: 'confirmed' | 'failed' | 'never'
  /** The chain cannot be asked at all while the refund confirms. */
  down: boolean
  /** The tip (confirmed) block height; each look at the chain moves it 40 blocks on. */
  height: number
  /** The node answering statuses shows the refund only once the tip has reached this height. */
  visibleFrom: number
  /** That node is this many slots behind the tip. */
  statusLag: number
}

function rpcOf(chain: Chain): Rpc {
  return async (method, params) => {
    chain.calls.push(method)
    switch (method) {
      case 'getBalance':
        return { context: { slot: 1 }, value: Number(chain.balance) }
      case 'getAccountInfo':
        return {
          context: { slot: 1 },
          value: chain.accounts.has(String(params[0])) ? { owner: TOKEN_PROGRAM, lamports: 2_039_280 } : null,
        }
      case 'getTokenAccountBalance':
        return {
          context: { slot: 1 },
          value: { amount: String(chain.tokens.get(String(params[0])) ?? 0n), decimals: 6 },
        }
      case 'getLatestBlockhash':
        return { context: { slot: 1 }, value: { blockhash: BLOCKHASH, lastValidBlockHeight: LAST_VALID } }
      case 'sendTransaction':
        if (chain.send === 'reject') throw new RpcAnswerError(-32002, 'Transaction simulation failed')
        chain.sent.push(String(params[0]))
        if (chain.send === 'lost') throw new Error('Lunko Edge RPC: HTTP 504')
        if (chain.send === 'error') throw new RpcAnswerError(chain.sendCode, 'Internal error')
        return 'forwarded'
      case 'getEpochInfo': {
        if (chain.down) throw new Error('Lunko Edge RPC: HTTP 502')
        chain.height += 40
        const commitment = (params[0] as { commitment?: string } | undefined)?.commitment
        const height = commitment === 'finalized' ? chain.height - FINALITY_LAG : chain.height
        return { absoluteSlot: height + SLOTS_AHEAD, blockHeight: height, epoch: 900 }
      }
      case 'getSignatureStatuses': {
        if (chain.down) throw new Error('Lunko Edge RPC: HTTP 502')
        const context = { slot: chain.height + SLOTS_AHEAD - chain.statusLag }
        if (chain.landing === 'never' || chain.sent.length === 0 || chain.height < chain.visibleFrom) {
          return { context, value: [null] }
        }
        const err = chain.landing === 'failed' ? { InstructionError: [2, { Custom: 1 }] } : null
        return { context, value: [{ confirmationStatus: 'confirmed', confirmations: 1, err, slot: 1 }] }
      }
      default:
        throw new Error(`unexpected RPC method ${method}`)
    }
  }
}

async function setup(
  options: {
    chain?: Partial<Chain>
    clock?: { now: number }
    ledgerPath?: string
    rules?: RefundRules
    wallet?: Wallet
  } = {},
) {
  const wallet = options.wallet ?? (await newWallet())
  const chain: Chain = {
    accounts: new Set(),
    balance: 10_000_000n,
    calls: [],
    down: false,
    height: 900,
    landing: 'confirmed',
    send: 'ok',
    sendCode: undefined,
    sent: [],
    statusLag: 0,
    tokens: new Map(),
    visibleFrom: 0,
    ...options.chain,
  }
  const clock = options.clock ?? { now: NOON }
  const ledger = new RefundLedger(options.ledgerPath ?? null, () => clock.now)
  const refunder = createRefunder({
    ledger,
    now: () => clock.now,
    pollMs: 3_000,
    rpc: rpcOf(chain),
    rules: options.rules ?? DEFAULT_RULES,
    secret: SECRET,
    signer: wallet.signer,
    sleep: async (ms) => {
      clock.now += ms
    },
  })
  return { chain, clock, ledger, refunder, wallet }
}

/** The refund as sent: its signatures, and its instructions with account addresses. */
function decode(wire: string) {
  const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(wire))
  const message = getCompiledTransactionMessageDecoder().decode(transaction.messageBytes)
  if (message.version !== 0) throw new Error('expected a version 0 transaction')
  const keys = message.staticAccounts.map(String)
  const instructions = message.instructions.map((instruction) => ({
    accounts: (instruction.accountIndices ?? []).map((index) => keys[index]),
    data: Buffer.from(instruction.data ?? new Uint8Array()),
    program: keys[instruction.programAddressIndex],
  }))
  return { blockhash: String(message.lifetimeToken), instructions, keys, transaction }
}

function signedByMiaAlone(wire: string, wallet: Wallet) {
  const { keys, transaction } = decode(wire)
  assert.equal(keys[0], wallet.address, 'Mia pays the fee')
  assert.deepEqual(Object.keys(transaction.signatures), [wallet.address], 'and signs alone')
  const signature = transaction.signatures[wallet.address as Address]
  assert.ok(signature, 'the transaction carries her signature')
  assert.ok(verify(null, Buffer.from(transaction.messageBytes), wallet.publicKey, Buffer.from(signature)))
}

// ---------------------------------------------------------------------------------------------

describe('what goes back', () => {
  it('is exactly the SOL that arrived, not the amount asked, to the wallet it came from', async () => {
    const { chain, refunder, wallet } = await setup()
    const request = requestTo(wallet.address)
    const payer = randomAddress()
    const found = solPayment([request.reference], [{ from: payer, lamports: 1_500_000, to: wallet.address }])

    const outcome = await refunder.refund({ found, request, signature: randomSignature() })

    assert.deepEqual(outcome, { status: 'refunded' })
    assert.equal(chain.sent.length, 1)
    const { blockhash, instructions } = decode(chain.sent[0] ?? '')
    assert.equal(blockhash, BLOCKHASH)
    const transfer = instructions.find((instruction) => instruction.program === SYSTEM_PROGRAM)
    assert.deepEqual(transfer?.accounts, [wallet.address, payer])
    assert.equal(transfer?.data.readUInt32LE(0), 2, 'a System transfer')
    assert.equal(transfer?.data.readBigUInt64LE(4), 1_500_000n)
    signedByMiaAlone(chain.sent[0] ?? '', wallet)
  })

  for (const currency of ['USDC', 'SKR'] as const) {
    it(`is exactly the ${currency} that arrived, from Mia's token account to the account it left`, async () => {
      const { chain, refunder, wallet } = await setup()
      const request = requestTo(wallet.address, currency)
      const payer = randomAddress()
      const transfer = {
        amount: 120_000n,
        destination: randomAddress(),
        destinationOwner: wallet.address,
        owner: payer,
        source: randomAddress(),
      }
      chain.tokens.set(transfer.destination, 120_001n)

      const outcome = await refunder.refund({
        found: tokenPayment(request, [transfer]),
        request,
        signature: randomSignature(),
      })

      assert.deepEqual(outcome, { status: 'refunded' })
      const { instructions } = decode(chain.sent[0] ?? '')
      const checked = instructions.find((instruction) => instruction.program === TOKEN_PROGRAM)
      assert.deepEqual(checked?.accounts, [
        transfer.destination,
        PAY_MINTS['mainnet-beta'][currency],
        transfer.source,
        wallet.address,
      ])
      assert.equal(checked?.data[0], 12, 'TransferChecked')
      assert.equal(checked?.data.readBigUInt64LE(1), 120_000n)
      assert.equal(checked?.data[9], 6, 'with the decimals of the payment')
      signedByMiaAlone(chain.sent[0] ?? '', wallet)
    })
  }

  it('carries the compute budget and priority price the app pays with', async () => {
    const { chain, refunder, wallet } = await setup()
    const request = requestTo(wallet.address)
    const found = solPayment([request.reference], [{ from: randomAddress(), lamports: 1_000_000, to: wallet.address }])
    await refunder.refund({ found, request, signature: randomSignature() })
    const budget = decode(chain.sent[0] ?? '').instructions.filter((item) => item.program === COMPUTE_BUDGET_PROGRAM)
    assert.equal(budget[0]?.data[0], 2)
    assert.equal(budget[0]?.data.readUInt32LE(1), 3_000)
    assert.equal(budget[1]?.data[0], 3)
    assert.equal(budget[1]?.data.readBigUInt64LE(1), 100_000n)
    assert.equal(refundFee('sol', 100_000n), 5_300n)
    assert.equal(refundFee('token', 100_000n), 7_000n)
  })
})

describe('the same sender, or nobody', () => {
  it('holds a payment with two transfers to Mia', async () => {
    const { chain, refunder, wallet } = await setup()
    const request = requestTo(wallet.address)
    const found = solPayment(
      [request.reference],
      [
        { from: randomAddress(), lamports: 1_000_000, to: wallet.address },
        { from: randomAddress(), lamports: 1_000_000, to: wallet.address },
      ],
    )
    assert.deepEqual(await refunder.refund({ found, request, signature: randomSignature() }), {
      reason: 'ambiguous',
      status: 'held',
    })
    const usdc = requestTo(wallet.address, 'USDC')
    const twice = (owner: string) => ({
      amount: 100_000n,
      destination: randomAddress(),
      destinationOwner: wallet.address,
      owner,
      source: randomAddress(),
    })
    const tokens = tokenPayment(usdc, [twice(randomAddress()), twice(randomAddress())])
    assert.equal(
      (await refunder.refund({ found: tokens, request: usdc, signature: randomSignature() })).reason,
      'ambiguous',
    )
    assert.equal(chain.sent.length, 0)
  })

  it('never sends anything to Mia herself', async () => {
    const { chain, refunder, wallet } = await setup()
    const request = requestTo(wallet.address)
    const found = solPayment([request.reference], [{ from: wallet.address, lamports: 1_000_000, to: wallet.address }])
    assert.equal((await refunder.refund({ found, request, signature: randomSignature() })).reason, 'sender')
    assert.equal(chain.sent.length, 0)
  })

  it('holds a token payment whose source account cannot be told', async () => {
    const { chain, refunder, wallet } = await setup()
    const request = requestTo(wallet.address, 'USDC')
    const found = tokenPayment(
      request,
      [
        {
          amount: 100_000n,
          destination: randomAddress(),
          destinationOwner: wallet.address,
          owner: randomAddress(),
          source: randomAddress(),
        },
      ],
      { knownSource: false },
    )
    assert.equal((await refunder.refund({ found, request, signature: randomSignature() })).reason, 'sender')
    assert.equal(chain.sent.length, 0)
  })

  it('never refunds a failed transaction, one without the request, or a token program it does not know', async () => {
    const { chain, refunder, wallet } = await setup()
    const request = requestTo(wallet.address)
    const transfer = [{ from: randomAddress(), lamports: 1_000_000, to: wallet.address }]
    const failed = solPayment([request.reference], transfer, { err: { InstructionError: [0, 'Custom'] } })
    const unrelated = solPayment([randomAddress()], transfer)
    assert.equal((await refunder.refund({ found: failed, request, signature: randomSignature() })).reason, 'not_paid')
    assert.equal(
      (await refunder.refund({ found: unrelated, request, signature: randomSignature() })).reason,
      'not_paid',
    )
    const usdc = requestTo(wallet.address, 'USDC')
    const other = tokenPayment(
      usdc,
      [
        {
          amount: 100_000n,
          destination: randomAddress(),
          destinationOwner: wallet.address,
          owner: randomAddress(),
          source: randomAddress(),
        },
      ],
      { programId: TOKEN_2022_PROGRAM },
    )
    assert.equal((await refunder.refund({ found: other, request: usdc, signature: randomSignature() })).reason, 'asset')
    assert.equal(chain.sent.length, 0)
  })
})

describe('once', () => {
  it('once per request: a second notice of the same payment sends nothing', async () => {
    const { chain, refunder, wallet } = await setup()
    const request = requestTo(wallet.address)
    const found = solPayment([request.reference], [{ from: randomAddress(), lamports: 1_000_000, to: wallet.address }])
    const signature = randomSignature()
    assert.equal((await refunder.refund({ found, request, signature })).status, 'refunded')
    assert.equal((await refunder.refund({ found, request, signature })).status, 'already')
    const another = solPayment(
      [request.reference],
      [{ from: randomAddress(), lamports: 1_000_000, to: wallet.address }],
    )
    assert.equal((await refunder.refund({ found: another, request, signature: randomSignature() })).status, 'already')
    assert.equal(chain.sent.length, 1)
  })

  it('once per payment: one transaction that pays two requests is refunded once', async () => {
    const { chain, refunder, wallet } = await setup()
    const first = requestTo(wallet.address)
    const second = requestTo(wallet.address)
    const found = solPayment(
      [first.reference, second.reference],
      [{ from: randomAddress(), lamports: 1_000_000, to: wallet.address }],
    )
    const signature = randomSignature()
    assert.equal((await refunder.refund({ found, request: first, signature })).status, 'refunded')
    assert.equal((await refunder.refund({ found, request: second, signature })).status, 'already')
    assert.equal(chain.sent.length, 1)
  })

  it('two notices at the same moment send one refund', async () => {
    const { chain, refunder, wallet } = await setup()
    const request = requestTo(wallet.address)
    const found = solPayment([request.reference], [{ from: randomAddress(), lamports: 1_000_000, to: wallet.address }])
    const signature = randomSignature()
    const outcomes = await Promise.all([
      refunder.refund({ found, request, signature }),
      refunder.refund({ found, request, signature }),
    ])
    assert.deepEqual(outcomes.map((outcome) => outcome.status).sort(), ['already', 'refunded'])
    assert.equal(chain.sent.length, 1)
  })
})

describe('limits', () => {
  const pay = (wallet: Wallet, lamports: number, from = randomAddress()) => {
    const request = requestTo(wallet.address)
    return {
      found: solPayment([request.reference], [{ from, lamports, to: wallet.address }]),
      request,
      signature: randomSignature(),
    }
  }

  it('holds a single refund above the limit for a person', async () => {
    // Her balance already holds the payment, as it would on the chain.
    const { chain, refunder, wallet } = await setup({ chain: { balance: 50_000_000n } })
    assert.equal((await refunder.refund(pay(wallet, 10_000_000))).status, 'refunded')
    assert.deepEqual(await refunder.refund(pay(wallet, 10_000_001)), { reason: 'over_limit', status: 'held' })
    assert.equal(chain.sent.length, 1)
  })

  it('makes at most the daily number of refunds, and again the next day', async () => {
    const { chain, clock, refunder, wallet } = await setup({ rules: { ...DEFAULT_RULES, dailyCount: 2 } })
    assert.equal((await refunder.refund(pay(wallet, 1_000_000))).status, 'refunded')
    assert.equal((await refunder.refund(pay(wallet, 1_000_000))).status, 'refunded')
    assert.deepEqual(await refunder.refund(pay(wallet, 1_000_000)), { reason: 'daily_limit', status: 'held' })
    clock.now += DAY
    assert.equal((await refunder.refund(pay(wallet, 1_000_000))).status, 'refunded')
    assert.equal(chain.sent.length, 3)
  })

  it('refunds one sender at most three times a day', async () => {
    const { chain, refunder, wallet } = await setup()
    const payer = randomAddress()
    for (let round = 0; round < 3; round += 1) {
      assert.equal((await refunder.refund(pay(wallet, 1_000_000, payer))).status, 'refunded')
    }
    assert.deepEqual(await refunder.refund(pay(wallet, 1_000_000, payer)), { reason: 'sender_limit', status: 'held' })
    assert.equal((await refunder.refund(pay(wallet, 1_000_000))).status, 'refunded', 'another sender still is')
    assert.equal(chain.sent.length, 4)
  })

  it('refunds at most the daily amount of an asset', async () => {
    const rules = { ...DEFAULT_RULES, dailyUnits: { ...DEFAULT_RULES.dailyUnits, SOL: 2_000_000n } }
    const { chain, refunder, wallet } = await setup({ rules })
    assert.equal((await refunder.refund(pay(wallet, 1_500_000))).status, 'refunded')
    assert.deepEqual(await refunder.refund(pay(wallet, 1_000_000)), { reason: 'daily_limit', status: 'held' })
    assert.equal((await refunder.refund(pay(wallet, 500_000))).status, 'refunded')
    assert.equal(chain.sent.length, 2)
  })
})

describe('the balance floor', () => {
  it('stops below the floor and goes on after a top-up', async () => {
    const { chain, refunder, wallet } = await setup()
    const needed = DEFAULT_RULES.floorLamports + refundFee('sol', DEFAULT_RULES.computeUnitPrice) + 1_000_000n
    chain.balance = needed - 1n
    const payment = (() => {
      const request = requestTo(wallet.address)
      return {
        found: solPayment([request.reference], [{ from: randomAddress(), lamports: 1_000_000, to: wallet.address }]),
        request,
        signature: randomSignature(),
      }
    })()
    assert.deepEqual(await refunder.refund(payment), { reason: 'low_balance', status: 'held' })
    assert.equal(chain.calls.includes('sendTransaction'), false)
    chain.balance = needed
    assert.equal((await refunder.refund(payment)).status, 'refunded', 'a held refund may go out later')
  })

  it('a token refund needs the fee above the floor, and the tokens still there', async () => {
    const { chain, refunder, wallet } = await setup()
    const request = requestTo(wallet.address, 'SKR')
    const transfer = {
      amount: 10_000_000n,
      destination: randomAddress(),
      destinationOwner: wallet.address,
      owner: randomAddress(),
      source: randomAddress(),
    }
    const payment = { found: tokenPayment(request, [transfer]), request, signature: randomSignature() }
    chain.tokens.set(transfer.destination, 10_000_000n)
    chain.balance = DEFAULT_RULES.floorLamports + refundFee('token', DEFAULT_RULES.computeUnitPrice) - 1n
    assert.deepEqual(await refunder.refund(payment), { reason: 'low_balance', status: 'held' })
    chain.balance = 10_000_000n
    chain.tokens.set(transfer.destination, 9_999_999n)
    assert.deepEqual(await refunder.refund(payment), { reason: 'low_balance', status: 'held' })
    chain.tokens.set(transfer.destination, 10_000_000n)
    assert.equal((await refunder.refund(payment)).status, 'refunded')
    assert.equal(chain.sent.length, 1)
  })
})

describe('sending', () => {
  const paymentTo = (wallet: Wallet) => {
    const request = requestTo(wallet.address)
    return {
      found: solPayment([request.reference], [{ from: randomAddress(), lamports: 1_000_000, to: wallet.address }]),
      request,
      signature: randomSignature(),
    }
  }

  it('a refund the RPC rejects in preflight (-32002) moved nothing and may be tried again', async () => {
    const { chain, refunder, wallet } = await setup({ chain: { send: 'reject' } })
    const payment = paymentTo(wallet)
    assert.deepEqual(await refunder.refund(payment), { reason: 'rejected', status: 'failed' })
    chain.send = 'ok'
    assert.equal((await refunder.refund(payment)).status, 'refunded')
  })

  for (const code of [-32005, -32603, undefined]) {
    it(`an answer with another error (${code ?? 'no code'}) is settled by the chain: sent once`, async () => {
      const { chain, refunder, wallet } = await setup({ chain: { send: 'error', sendCode: code } })
      const payment = paymentTo(wallet)
      assert.equal((await refunder.refund(payment)).status, 'refunded')
      assert.equal((await refunder.refund(payment)).status, 'already')
      assert.equal(chain.sent.length, 1)
    })
  }

  it('a lost answer is settled by the chain', async () => {
    const { chain, refunder, wallet } = await setup({ chain: { send: 'lost' } })
    assert.equal((await refunder.refund(paymentTo(wallet))).status, 'refunded')
    assert.equal(chain.sent.length, 1)
  })

  it('a refund that never lands expires once the finalized height has passed it, and may be tried again', async () => {
    const { chain, refunder, wallet } = await setup({ chain: { landing: 'never' } })
    const payment = paymentTo(wallet)
    assert.deepEqual(await refunder.refund(payment), { reason: 'expired', status: 'failed' })
    // Tip 940, 980, 1020 (only the confirmed height past 1000), 1060 (finalized 1028): four looks.
    assert.equal(chain.calls.filter((call) => call === 'getEpochInfo').length, 4)
    assert.ok(chain.height - FINALITY_LAG > LAST_VALID)
    chain.landing = 'confirmed'
    assert.equal((await refunder.refund(payment)).status, 'refunded')
    assert.equal(chain.sent.length, 2)
  })

  it('waits while only the confirmed height has passed the blockhash, and settles when the refund shows', async () => {
    // The status node shows the refund only at tip 1060; at tip 1020 the confirmed height is past
    // the last valid height but the finalized one (988) is not, so a null there proves nothing.
    const { chain, refunder, wallet } = await setup({ chain: { visibleFrom: LAST_VALID + 60 } })
    const payment = paymentTo(wallet)
    assert.equal((await refunder.refund(payment)).status, 'refunded')
    assert.equal(chain.calls.filter((call) => call === 'getEpochInfo').length, 4)
    assert.equal((await refunder.refund(payment)).status, 'already')
    assert.equal(chain.sent.length, 1)
  })

  it('waits for a status node that has not reached the finalized slot', async () => {
    // From tip 1060 the finalized height is past the blockhash, but the node answering statuses is
    // 200 slots behind the finalized slot: its null proves nothing until it shows the refund.
    const { chain, refunder, wallet } = await setup({ chain: { statusLag: 200, visibleFrom: LAST_VALID + 100 } })
    const payment = paymentTo(wallet)
    assert.equal((await refunder.refund(payment)).status, 'refunded')
    assert.equal((await refunder.refund(payment)).status, 'already')
    assert.equal(chain.sent.length, 1)
  })

  it('never calls a refund expired on the word of a node behind the finalized slot', async () => {
    const { chain, refunder, wallet } = await setup({ chain: { landing: 'never', statusLag: 200 } })
    const payment = paymentTo(wallet)
    assert.equal((await refunder.refund(payment)).status, 'unknown')
    assert.equal((await refunder.refund(payment)).status, 'already')
    assert.equal(chain.sent.length, 1)
  })

  it('a refund that failed on the chain is final', async () => {
    const { chain, refunder, wallet } = await setup({ chain: { landing: 'failed' } })
    const payment = paymentTo(wallet)
    assert.equal((await refunder.refund(payment)).status, 'failed_onchain')
    assert.equal((await refunder.refund(payment)).status, 'already')
    assert.equal(chain.sent.length, 1)
  })

  it('when the chain cannot be asked, the refund is final: never sent twice', async () => {
    const { chain, refunder, wallet } = await setup({ chain: { down: true } })
    const payment = paymentTo(wallet)
    assert.equal((await refunder.refund(payment)).status, 'unknown')
    chain.down = false
    assert.equal((await refunder.refund(payment)).status, 'already')
    assert.equal(chain.sent.length, 1)
  })
})

describe('switch and memory', () => {
  it('is off unless MIA_REFUNDS=on', () => {
    assert.equal(rulesFromEnv({}), null)
    assert.equal(rulesFromEnv({ MIA_REFUNDS: 'true' }), null)
    assert.equal(rulesFromEnv({ MIA_REFUNDS: 'on' }), DEFAULT_RULES)
  })

  it('the ledger outlives a restart and holds no address and no signature', async () => {
    const path = freshPath('refunds')
    const wallet = await newWallet()
    const payer = randomAddress()
    const signature = randomSignature()
    const request = requestTo(wallet.address)
    const found = solPayment([request.reference], [{ from: payer, lamports: 1_000_000, to: wallet.address }])
    const first = await setup({ ledgerPath: path, wallet })
    assert.equal((await first.refunder.refund({ found, request, signature })).status, 'refunded')

    const restarted = await setup({ ledgerPath: path, wallet })
    assert.equal((await restarted.refunder.refund({ found, request, signature })).status, 'already')
    assert.equal(restarted.chain.sent.length, 0)

    const text = readFileSync(path, 'utf8')
    for (const secret of [payer, signature, wallet.address, request.reference]) {
      assert.equal(text.includes(secret), false)
    }
    assert.deepEqual(
      text
        .trim()
        .split('\n')
        .map((line) => (JSON.parse(line) as { status: string }).status),
      ['sending', 'refunded'],
    )
  })

  it('the ledger keeps a week across a restart', async () => {
    const path = freshPath('refunds')
    const { refunder, wallet } = await setup({ ledgerPath: path })
    const request = requestTo(wallet.address)
    const found = solPayment([request.reference], [{ from: randomAddress(), lamports: 1_000_000, to: wallet.address }])
    await refunder.refund({ found, request, signature: randomSignature() })
    new RefundLedger(path, () => NOON + 6 * DAY)
    assert.equal(readFileSync(path, 'utf8').trim().split('\n').length, 2)
    new RefundLedger(path, () => NOON + 8 * DAY)
    assert.equal(readFileSync(path, 'utf8'), '')
  })

  it('a running ledger drops records older than a week, from the file too', async () => {
    const path = freshPath('refunds')
    const { clock, ledger, refunder, wallet } = await setup({ ledgerPath: path })
    const payment = () => {
      const request = requestTo(wallet.address)
      return {
        found: solPayment([request.reference], [{ from: randomAddress(), lamports: 1_000_000, to: wallet.address }]),
        request,
        signature: randomSignature(),
      }
    }
    const requestsInFile = () =>
      readFileSync(path, 'utf8')
        .trim()
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => (JSON.parse(line) as { request: string }).request)
    const first = payment()
    assert.equal((await refunder.refund(first)).status, 'refunded')

    clock.now += 6 * DAY
    ledger.prune()
    assert.deepEqual(requestsInFile(), [first.request.requestId, first.request.requestId], 'six days on, kept')

    // Eight days on, the first record of a new UTC day clears the old ones before it is written.
    clock.now += 2 * DAY
    const second = payment()
    assert.equal((await refunder.refund(second)).status, 'refunded')
    assert.deepEqual(requestsInFile(), [second.request.requestId, second.request.requestId])

    // With no refund at all, Mia's retention timer does it.
    clock.now += 8 * DAY
    ledger.prune()
    assert.equal(readFileSync(path, 'utf8'), '')
  })

  it('requests outlive a restart, until a day after they expire', () => {
    const path = freshPath('requests')
    const book = new RequestBook(path, () => NOON)
    const recipient = randomAddress()
    const fresh = requestTo(recipient)
    const old = { ...requestTo(recipient), expiresAt: new Date(NOON - 2 * DAY).toISOString() }
    book.add(fresh)
    book.add(old)
    const restarted = new RequestBook(path, () => NOON)
    assert.deepEqual(restarted.get(fresh.requestId), fresh)
    assert.equal(restarted.get(old.requestId), undefined)
    assert.equal(readFileSync(path, 'utf8').trim().split('\n').length, 1)
    assert.equal(new RequestBook(path, () => NOON + 2 * DAY + 1).get(fresh.requestId), undefined)
  })

  it('a running request book drops requests a day after they expire, from the file too', () => {
    const path = freshPath('requests')
    const clock = { now: NOON }
    const book = new RequestBook(path, () => clock.now)
    const first = requestTo(randomAddress()) // expires at NOON + DAY
    book.add(first)

    clock.now = NOON + 2 * DAY // a day past its expiry: still there
    book.prune()
    assert.deepEqual(book.get(first.requestId), first)

    // A new UTC day: the next request clears the old one before it is written.
    clock.now = NOON + 3 * DAY
    const second = { ...requestTo(randomAddress()), expiresAt: new Date(clock.now + DAY).toISOString() }
    book.add(second)
    assert.equal(book.get(first.requestId), undefined)
    assert.deepEqual(
      readFileSync(path, 'utf8')
        .trim()
        .split('\n')
        .map((line) => (JSON.parse(line) as { requestId: string }).requestId),
      [second.requestId],
    )

    // With no request at all, Mia's retention timer does it.
    clock.now += 2 * DAY + 1
    book.prune()
    assert.equal(book.get(second.requestId), undefined)
    assert.equal(readFileSync(path, 'utf8'), '')
  })

  it('the ledger key is derived from the database key, never the database key itself', () => {
    const databaseKey = randomBytes(32)
    const secret = ledgerSecret(databaseKey)
    assert.equal(secret.length, 32)
    assert.deepEqual(ledgerSecret(databaseKey), secret, 'the same after a restart')
    assert.notDeepEqual(Buffer.from(secret), databaseKey)
    assert.notDeepEqual(ledgerSecret(randomBytes(32)), secret)
    // RFC 5869 by hand: extract with an empty salt (HashLen zero bytes), then one block of expand.
    const prk = createHmac('sha256', Buffer.alloc(32)).update(databaseKey).digest()
    const okm = createHmac('sha256', prk)
      .update(Buffer.concat([Buffer.from('LUNKO refund ledger v1'), Buffer.of(1)]))
      .digest()
    assert.deepEqual(Buffer.from(secret), okm)
  })

  it('asks for SKR only where SKR exists', () => {
    assert.equal(requestTo(randomAddress(), 'SKR').mint, 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3')
    assert.throws(() =>
      newRequest({
        amount: '10',
        cluster: 'devnet',
        currency: 'SKR',
        expiresAt: new Date(NOON).toISOString(),
        handle: 'mia_demo',
        recipient: randomAddress(),
      }),
    )
  })
})

describe('real money only, and room for it before she asks', () => {
  const practiceRequest = (recipient: string) =>
    newRequest({
      amount: '0.001',
      cluster: 'devnet',
      currency: 'SOL',
      expiresAt: new Date(NOON + DAY).toISOString(),
      handle: 'mia_demo',
      recipient,
    })
  const solPaid = (wallet: Wallet, lamports: number) => {
    const request = requestTo(wallet.address)
    return {
      found: solPayment([request.reference], [{ from: randomAddress(), lamports, to: wallet.address }]),
      request,
      signature: randomSignature(),
    }
  }

  it('never sends practice money back: it has no value', async () => {
    assert.deepEqual(DEFAULT_RULES.networks, ['mainnet'])
    const { chain, refunder, wallet } = await setup()
    const request = practiceRequest(wallet.address)
    const found = solPayment([request.reference], [{ from: randomAddress(), lamports: 1_000_000, to: wallet.address }])
    assert.deepEqual(await refunder.refund({ found, request, signature: randomSignature() }), {
      reason: 'practice',
      status: 'held',
    })
    assert.deepEqual(chain.calls, [], 'not even a look at the chain')
  })

  it('has room while her SOL pays the refund fee above the floor; a SOL refund comes out of the payment', async () => {
    const tokenNeeds = DEFAULT_RULES.floorLamports + refundFee('token', DEFAULT_RULES.computeUnitPrice)
    const { chain, refunder, wallet } = await setup({ chain: { balance: tokenNeeds } })
    chain.accounts.add(await associatedTokenAccount(wallet.address, String(PAY_MINTS['mainnet-beta'].USDC)))
    assert.equal(await refunder.room('USDC', 100_000n, 'mainnet'), true)
    chain.balance = tokenNeeds - 1n
    assert.equal(await refunder.room('USDC', 100_000n, 'mainnet'), false)
    const solNeeds = DEFAULT_RULES.floorLamports + refundFee('sol', DEFAULT_RULES.computeUnitPrice)
    chain.balance = solNeeds
    assert.equal(await refunder.room('SOL', 1_000_000n, 'mainnet'), true)
    chain.balance = solNeeds - 1n
    assert.equal(await refunder.room('SOL', 1_000_000n, 'mainnet'), false)
  })

  it('has no room on a network she does not refund on, or for more than one refund sends back', async () => {
    const { chain, refunder } = await setup()
    assert.equal(await refunder.room('SOL', 1_000_000n, 'devnet'), false)
    assert.equal(await refunder.room('USDC', DEFAULT_RULES.maxUnits.USDC + 1n, 'mainnet'), false)
    assert.equal(await refunder.room('USDC', 0n, 'mainnet'), false)
    assert.deepEqual(chain.calls, [], 'decided without the chain')
  })

  it('has no room once the day is used up, and again the next day', async () => {
    const { clock, refunder, wallet } = await setup({ rules: { ...DEFAULT_RULES, dailyCount: 1 } })
    assert.equal(await refunder.room('SOL', 1_000_000n, 'mainnet'), true)
    assert.equal((await refunder.refund(solPaid(wallet, 1_000_000))).status, 'refunded')
    assert.equal(await refunder.room('SOL', 1_000_000n, 'mainnet'), false)
    clock.now += DAY
    assert.equal(await refunder.room('SOL', 1_000_000n, 'mainnet'), true)
  })

  it('has no room past the daily amount of the asset', async () => {
    const rules = { ...DEFAULT_RULES, dailyUnits: { ...DEFAULT_RULES.dailyUnits, SOL: 2_000_000n } }
    const { refunder, wallet } = await setup({ rules })
    assert.equal((await refunder.refund(solPaid(wallet, 1_500_000))).status, 'refunded')
    assert.equal(await refunder.room('SOL', 500_000n, 'mainnet'), true)
    assert.equal(await refunder.room('SOL', 500_001n, 'mainnet'), false)
  })

  it('has room for a token only once her account for it is open, so no payer pays its rent; and remembers it', async () => {
    const { chain, refunder, wallet } = await setup()
    const account = await associatedTokenAccount(wallet.address, String(PAY_MINTS['mainnet-beta'].USDC))
    assert.equal(await refunder.room('USDC', 100_000n, 'mainnet'), false)
    chain.accounts.add(account)
    assert.equal(await refunder.room('USDC', 100_000n, 'mainnet'), true)
    chain.calls.length = 0
    assert.equal(await refunder.room('USDC', 100_000n, 'mainnet'), true)
    assert.deepEqual(chain.calls, ['getBalance'], 'an open account is not asked about again')
    assert.equal(await refunder.room('SKR', 10_000_000n, 'mainnet'), false, 'each token has its own account')
    assert.equal(await refunder.room('SOL', 1_000_000n, 'mainnet'), true, 'SOL needs none')
  })

  it('calls her funds low below a day of refunds at the limit above the floor, or without the account', async () => {
    const day =
      DEFAULT_RULES.floorLamports +
      BigInt(DEFAULT_RULES.dailyCount) * refundFee('token', DEFAULT_RULES.computeUnitPrice)
    assert.equal(day, 1_350_000n)
    const { chain, refunder, wallet } = await setup({ chain: { balance: day } })
    assert.equal(await refunder.funds('mainnet', 'SOL'), 'ok')
    assert.equal(await refunder.funds('mainnet', 'USDC'), 'low', 'her USDC account is not open')
    chain.accounts.add(await associatedTokenAccount(wallet.address, String(PAY_MINTS['mainnet-beta'].USDC)))
    assert.equal(await refunder.funds('mainnet', 'USDC'), 'ok')
    chain.balance = day - 1n
    assert.equal(await refunder.funds('mainnet', 'USDC'), 'low')
  })
})
