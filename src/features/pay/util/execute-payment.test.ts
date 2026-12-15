import { describe, expect, it, jest } from '@jest/globals'
import { type Address, address, getBase58Decoder, type TransactionSendingSigner } from '@solana/kit'
import type { Account } from '@/adapters/wallet'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'
import { GENESIS_HASH, WrongNetwork } from '@/features/cluster/data-access/genesis'
import { PAY_COPY } from '@/features/pay/pay-copy'

import {
  executePayment,
  NotEnoughFunds,
  PaymentMissing,
  PaymentUnchecked,
  type PendingPayment,
  type PendingPayments,
  quotePayment,
  reconcilePendingPayment,
  settleSignature,
} from './execute-payment'
import type { PayRequest } from './pay-request'
import { paymentProblem } from './payment-problem'
import { TOKEN_PROGRAM } from './payment-instructions'

jest.mock('@/features/cluster/data-access/create-solana-client', () => ({}))

const PAYER = '3U1ed44gPk8b3foSZhA83whtwmFThHYYii4BkLTw9x4d'
const MIA = 'J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh'
const REFERENCE = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
const FAST = { giveUpMs: 200, graceMs: 0, pollMs: 1 }
const sig = (fill: number) => getBase58Decoder().decode(new Uint8Array(64).fill(fill))
const LANDED = sig(1)
const SHORT = sig(2)
const STRANGER = sig(3)
const REAL = sig(4)

const request = (overrides: Partial<PayRequest> = {}): PayRequest => ({
  amount: '5',
  cluster: 'mainnet-beta',
  currency: 'USDC',
  handle: 'mia_demo',
  mint: USDC as Address,
  proof: '1'.repeat(64),
  recipient: MIA as Address,
  reference: REFERENCE as Address,
  requestId: '11111111-1111-4111-8111-111111111111',
  ...overrides,
})

/** A payment as `getTransaction` returns it with `jsonParsed`. */
function tokenPayment(from = PAYER, amount = '5000000') {
  return {
    blockTime: 1_765_000_000n,
    meta: { err: null, postTokenBalances: [{ accountIndex: 2, owner: MIA }] },
    transaction: {
      message: {
        accountKeys: [
          { pubkey: from },
          { pubkey: 'SourceAta111111111111111111111111111111111' },
          { pubkey: 'MiaAta11111111111111111111111111111111111' },
        ],
        instructions: [
          {
            parsed: {
              type: 'transferChecked',
              info: {
                authority: from,
                destination: 'MiaAta11111111111111111111111111111111111',
                mint: USDC,
                source: 'SourceAta111111111111111111111111111111111',
                tokenAmount: { amount, decimals: 6 },
              },
            },
            program: 'spl-token',
          },
        ],
      },
    },
  }
}

function fakeNetwork({
  genesis = GENESIS_HASH.mainnet as string,
  usdc = 10_000_000n,
  simulationError = null as unknown,
} = {}) {
  const network = {
    byReference: [] as string[],
    genesis,
    simulated: [] as { wire: string; config: unknown }[],
    transactions: new Map<string, unknown>(),
    landed(signature: string, transaction: unknown) {
      network.byReference.unshift(signature)
      network.transactions.set(signature, transaction)
    },
  }
  const answer = (value: unknown) => ({ send: async () => value })
  const client = {
    rpc: {
      getAccountInfo: (account: string) =>
        answer(
          account === USDC
            ? { value: { data: { parsed: { info: { decimals: 6 }, type: 'mint' } }, owner: TOKEN_PROGRAM } }
            : { value: { data: ['', 'base64'], owner: TOKEN_PROGRAM } },
        ),
      getBalance: () => answer({ value: 1_000_000_000n }),
      getBlockHeight: () => answer(50n),
      getFeeForMessage: () => answer({ value: 5_000n }),
      getGenesisHash: () => answer(network.genesis),
      getLatestBlockhash: () =>
        answer({
          context: { slot: 1n },
          value: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: 100n },
        }),
      getMinimumBalanceForRentExemption: () => answer(2_039_280n),
      getSignaturesForAddress: (account: string) =>
        answer(account === REFERENCE ? network.byReference.map((signature) => ({ err: null, signature })) : []),
      getTokenAccountBalance: () => answer({ value: { amount: usdc.toString(), decimals: 6 } }),
      getTransaction: (signature: string) => answer(network.transactions.get(signature) ?? null),
      simulateTransaction: jest.fn((wire: string, config: unknown) => {
        network.simulated.push({ config, wire })
        return answer({ value: { err: simulationError, logs: [] } })
      }),
    },
  } as unknown as SolanaClient
  return { client, network }
}

function memoryPending() {
  const records = new Map<string, PendingPayment>()
  const store: PendingPayments = {
    clear: (id) => void records.delete(id),
    get: (id) => records.get(id),
    set: (pending) => void records.set(pending.requestId, pending),
  }
  return { records, store }
}

const wallet = (answer: () => Promise<Uint8Array[]>) => (signerAddress: string) =>
  ({ address: signerAddress, signAndSendTransactions: answer }) as unknown as TransactionSendingSigner

const account = { address: address(PAYER) } as unknown as Account

describe('paying a Verified request', () => {
  it('saves the pending record before the wallet opens and returns the wallet signature', async () => {
    const { client } = fakeNetwork()
    const { records, store } = memoryPending()
    const signature = new Uint8Array(64).fill(7)
    let recordWhenWalletOpened: PendingPayment | undefined
    const result = await executePayment({
      account,
      client,
      getTransactionSigner: wallet(async () => {
        recordWhenWalletOpened = records.get(request().requestId)
        return [signature]
      }),
      pending: store,
      request: request(),
      timing: FAST,
    })
    expect(result).toBe(getBase58Decoder().decode(signature))
    expect(recordWhenWalletOpened).toMatchObject({ payer: PAYER, reference: REFERENCE, lastValidBlockHeight: '100' })
  })

  it('finds the payment by its reference when the wallet stops without an answer', async () => {
    const { client, network } = fakeNetwork()
    const { store } = memoryPending()
    const onLookingOnNetwork = jest.fn()
    const result = await executePayment({
      account,
      client,
      getTransactionSigner: wallet(async () => {
        network.landed(LANDED, tokenPayment())
        throw Object.assign(new Error('Timed out waiting for response'), { code: 'Timed out waiting for response' })
      }),
      onLookingOnNetwork,
      pending: store,
      request: request(),
      timing: FAST,
    })
    expect(result).toBe(LANDED)
  })

  it('ignores a transaction with the reference that pays less or comes from someone else', async () => {
    const { client, network } = fakeNetwork()
    const { store } = memoryPending()
    network.landed(SHORT, tokenPayment(PAYER, '1'))
    network.landed(STRANGER, tokenPayment('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'))
    store.set({
      createdAt: 0,
      lastValidBlockHeight: '100',
      payer: PAYER,
      reference: REFERENCE,
      requestId: request().requestId,
    })
    expect(await reconcilePendingPayment(client, request(), store)).toBe('waiting')
    network.landed(REAL, tokenPayment())
    expect(await reconcilePendingPayment(client, request(), store)).toBe(REAL)
  })

  it('stops at once, nothing sent, when the wallet never opened the connection', async () => {
    const { client } = fakeNetwork()
    const { records, store } = memoryPending()
    const onLookingOnNetwork = jest.fn()
    const neverConnected = Object.assign(
      new Error(
        'com.solana.mobilewalletadapter.clientlib.scenario.LocalAssociationScenario$ConnectionFailedException: Unable to connect to websocket server',
      ),
      { code: 'EUNSPECIFIED' },
    )
    await expect(
      executePayment({
        account,
        client,
        getTransactionSigner: wallet(async () => {
          throw neverConnected
        }),
        onLookingOnNetwork,
        pending: store,
        request: request(),
        timing: { ...FAST, giveUpMs: 60_000 },
      }),
    ).rejects.toBe(neverConnected)
    expect(onLookingOnNetwork).not.toHaveBeenCalled()
    expect(records.size).toBe(0)
    expect(paymentProblem(neverConnected, PAY_COPY.uk.problems)).toBe(PAY_COPY.uk.problems.noConnection)
  })

  it('keeps looking on the network when the wallet closed after it received the payment', async () => {
    const { client } = fakeNetwork()
    const { records, store } = memoryPending()
    const onLookingOnNetwork = jest.fn()
    const closedInSession = Object.assign(new Error('java.util.concurrent.CancellationException'), {
      code: 'EUNSPECIFIED',
    })
    const failure = await executePayment({
      account,
      client,
      getTransactionSigner: wallet(async () => {
        throw closedInSession
      }),
      onLookingOnNetwork,
      pending: store,
      request: request(),
      timing: FAST,
    }).catch((error: unknown) => error)
    expect(onLookingOnNetwork).toHaveBeenCalled()
    expect(failure).toBeInstanceOf(PaymentUnchecked)
    expect(records.size).toBe(1)
  })

  /** The wallet closed inside the session while Android paused the app past the whole watch window. */
  async function pausedPastTheWindow(chainHeight: bigint) {
    const { client } = fakeNetwork()
    const { records, store } = memoryPending()
    let clock = 0
    client.rpc.getBlockHeight = (() => ({
      send: async () => chainHeight,
    })) as unknown as typeof client.rpc.getBlockHeight
    const failure = await executePayment({
      account,
      client,
      getTransactionSigner: wallet(async () => {
        throw Object.assign(new Error('java.util.concurrent.CancellationException'), { code: 'EUNSPECIFIED' })
      }),
      pending: store,
      request: request(),
      timing: {
        giveUpMs: 1_000,
        graceMs: 5_000,
        now: () => clock,
        pollMs: 1,
        // Android pauses the app while the wallet is in front: the first sleep wakes after the window.
        sleep: async () => {
          clock += 10_000
        },
      },
    }).catch((error: unknown) => error)
    return { failure, pendingLeft: records.size }
  }

  it('reads the network once more after a pause, and calls it unpaid only past the margin', async () => {
    // The payment's last valid height is 100; the margin is EXPIRY_MARGIN_BLOCKS (32).
    const past = await pausedPastTheWindow(133n)
    expect(past.failure).toBeInstanceOf(PaymentMissing)
    expect(past.pendingLeft).toBe(0)
  })

  it('stays unsure after a pause while the height is still within the margin', async () => {
    // A node a few blocks behind may not show a payment that landed just before the last valid height.
    const within = await pausedPastTheWindow(132n)
    expect(within.failure).toBeInstanceOf(PaymentUnchecked)
    expect(within.pendingLeft).toBe(1)
  })

  it('refuses before the wallet opens when the payer lacks the token', async () => {
    const { client } = fakeNetwork({ usdc: 1_000_000n })
    const { records, store } = memoryPending()
    const opened = jest.fn(async () => [] as Uint8Array[])
    await expect(
      executePayment({
        account,
        client,
        getTransactionSigner: wallet(opened),
        pending: store,
        request: request(),
        timing: FAST,
      }),
    ).rejects.toBeInstanceOf(NotEnoughFunds)
    expect(opened).not.toHaveBeenCalled()
    expect(records.size).toBe(0)
  })

  it('stops before anything is built when the node answers for another network, and says so plainly', async () => {
    // A mainnet request read from a devnet node: its first block is devnet's.
    const { client } = fakeNetwork({ genesis: GENESIS_HASH.devnet })
    const { records, store } = memoryPending()
    const opened = jest.fn(async () => [] as Uint8Array[])
    const paying = executePayment({
      account,
      client,
      getTransactionSigner: wallet(opened),
      pending: store,
      request: request(),
      timing: FAST,
    })
    await expect(paying).rejects.toBeInstanceOf(WrongNetwork)
    expect(opened).not.toHaveBeenCalled()
    expect(records.size).toBe(0)
    const error = await paying.catch((reason: unknown) => reason)
    expect(paymentProblem(error, PAY_COPY.en.problems)).toBe(PAY_COPY.en.problems.wrongNetwork)
  })
})

describe('quoting a Verified request before the wallet opens', () => {
  it('names the fee and simulates the unsigned payment without asking the wallet', async () => {
    const { client, network } = fakeNetwork()
    const quote = await quotePayment(client, request(), address(PAYER))
    expect(quote).toMatchObject({
      accountLamports: 0n,
      decimals: 6,
      feeLamports: 5_000n,
      notEnough: null,
      units: 5_000_000n,
    })
    expect(quote.simulationError).toBeNull()
    expect(network.simulated).toHaveLength(1)
    expect(network.simulated[0]?.config).toMatchObject({ replaceRecentBlockhash: true, sigVerify: false })
  })

  it('reports a shortfall instead of simulating, and the network reason when the simulation fails', async () => {
    const poor = fakeNetwork({ usdc: 1_000_000n })
    const short = await quotePayment(poor.client, request(), address(PAYER))
    expect(short.notEnough).toBeInstanceOf(NotEnoughFunds)
    expect(poor.network.simulated).toHaveLength(0)

    const failing = fakeNetwork({ simulationError: { InstructionError: [3, { Custom: 1 }] } })
    const quote = await quotePayment(failing.client, request(), address(PAYER))
    expect(quote.simulationError).toBe('{"InstructionError":[3,{"Custom":1}]}')
  })
})

describe('a signature the wallet returned that the network has not confirmed', () => {
  /** The chain at `height`, with `status` for the payment's signature (null: never seen). */
  const chain = (height: bigint, status: unknown) =>
    ({
      rpc: {
        getBlockHeight: () => ({ send: async () => height }),
        getSignatureStatuses: () => ({ send: async () => ({ value: [status] }) }),
      },
    }) as unknown as SolanaClient

  it('is paid when it landed late, even after its last valid height', async () => {
    const landed = { confirmationStatus: 'confirmed', err: null }
    await expect(settleSignature(chain(150n, landed), REAL, 100n)).resolves.toBe('confirmed')
    await expect(
      settleSignature(chain(150n, { ...landed, err: { InstructionError: [0, 'Custom'] } }), REAL, 100n),
    ).resolves.toBe('failed')
  })

  it('never arrives once the height passed its last valid height by the margin and the chain has not seen it', async () => {
    // EXPIRY_MARGIN_BLOCKS (32) covers a status node a few blocks behind the height node.
    await expect(settleSignature(chain(132n, null), REAL, 100n)).resolves.toBe('waiting')
    await expect(settleSignature(chain(133n, null), REAL, 100n)).resolves.toBe('expired')
  })

  it('may still arrive before that height, or when it is only processed, or when the height is unknown', async () => {
    await expect(settleSignature(chain(100n, null), REAL, 100n)).resolves.toBe('waiting')
    await expect(
      settleSignature(chain(150n, { confirmationStatus: 'processed', err: null }), REAL, 100n),
    ).resolves.toBe('waiting')
    await expect(settleSignature(chain(500n, null), REAL, null)).resolves.toBe('waiting')
  })
})
