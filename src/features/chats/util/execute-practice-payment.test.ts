import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals'
import { address, getBase58Decoder, type TransactionSendingSigner } from '@solana/kit'
import type { Account } from '@/adapters/wallet'

import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'
import { GENESIS_HASH } from '@/features/cluster/data-access/genesis'

import {
  executePracticePayment,
  PracticePaymentMissing,
  PracticePaymentUnchecked,
  transferSolInstruction,
} from './execute-practice-payment'
import { practicePaymentProblem } from './practice-payment-problem'

jest.mock('@/features/cluster/data-access/create-solana-client', () => ({}))

const PAYER = '3U1ed44gPk8b3foSZhA83whtwmFThHYYii4BkLTw9x4d'
const MIA = 'J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh'
const STRANGER = '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM'
const LAMPORTS = 1_000_000n
const LAST_VALID_BLOCK_HEIGHT = 100n
const FAST = { giveUpMs: 200, graceMs: 0, pollMs: 1 }

/** A tiny network: Mia's transactions (newest first), the transactions themselves and the block height. */
function fakeNetwork() {
  const network = {
    blockHeight: 50n as bigint | 'unreachable',
    heightChecks: 0,
    lookups: 'answer' as 'answer' | 'unreachable',
    signatures: ['OLD'] as string[],
    transactions: new Map<string, unknown>(),
    pay(signature: string, from = PAYER, received = LAMPORTS) {
      network.signatures.unshift(signature)
      network.transactions.set(signature, {
        meta: { err: null, postBalances: [0n, 5n + received], preBalances: [0n, 5n] },
        transaction: { message: { accountKeys: [from, MIA] } },
      })
    },
  }
  const answer = (value: unknown) => ({ send: async () => value })
  const client = {
    rpc: {
      getBalance: () => answer({ value: 5_000_000_000n }),
      getBlockHeight: () => ({
        send: async () => {
          network.heightChecks += 1
          if (network.blockHeight === 'unreachable') throw new Error('offline')
          return network.blockHeight
        },
      }),
      getFeeForMessage: () => answer({ value: 5_000n }),
      getGenesisHash: () => answer(GENESIS_HASH.devnet),
      getLatestBlockhash: () =>
        answer({
          context: { slot: 1n },
          value: { blockhash: '11111111111111111111111111111111', lastValidBlockHeight: LAST_VALID_BLOCK_HEIGHT },
        }),
      getSignaturesForAddress: (_account: string, config: { limit: number; until?: string }) => ({
        send: async () => {
          if (config.until && network.lookups === 'unreachable') throw new Error('offline')
          const newer = config.until
            ? network.signatures.slice(0, network.signatures.indexOf(config.until))
            : network.signatures
          return newer.slice(0, config.limit).map((signature) => ({ signature }))
        },
      }),
      getTransaction: (signature: string) => answer(network.transactions.get(signature) ?? null),
    },
  } as unknown as SolanaClient
  return { client, network }
}

/** A wallet that answers the way `answer` says. */
function walletAnswering(answer: () => Promise<Uint8Array[]>) {
  return (signerAddress: string) =>
    ({ address: signerAddress, signAndSendTransactions: answer }) as unknown as TransactionSendingSigner
}

const silentWallet = walletAnswering(() => new Promise(() => undefined))
const walletError = (message: string, code?: unknown) => Object.assign(new Error(message), { code })
const TIMEOUT = walletError(
  'java.util.concurrent.TimeoutException: Timed out waiting for response with id=2',
  'Timed out waiting for response',
)

function pay(
  client: SolanaClient,
  getTransactionSigner: ReturnType<typeof walletAnswering>,
  onLookingOnNetwork = () => {},
) {
  return executePracticePayment({
    account: { address: address(PAYER) } as unknown as Account,
    client,
    getTransactionSigner,
    lamports: LAMPORTS,
    onLookingOnNetwork,
    recipient: MIA,
    timing: FAST,
  })
}

describe('practice payment', () => {
  beforeEach(() => {
    jest.spyOn(console, 'info').mockImplementation(() => undefined)
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('builds a System Program transfer with the exact amount', () => {
    const source = { address: address(PAYER) } as TransactionSendingSigner
    const instruction = transferSolInstruction(source, address(MIA), LAMPORTS)
    expect(instruction.programAddress).toBe('11111111111111111111111111111111')
    expect(Array.from(instruction.data)).toEqual([2, 0, 0, 0, 0x40, 0x42, 0x0f, 0, 0, 0, 0, 0])
    expect(instruction.accounts.map((account) => account.address)).toEqual([PAYER, MIA])
  })

  it('takes the signature the wallet answers with', async () => {
    const { client } = fakeNetwork()
    const bytes = new Uint8Array(64).fill(7)
    await expect(
      pay(
        client,
        walletAnswering(async () => [bytes]),
      ),
    ).resolves.toBe(getBase58Decoder().decode(bytes))
  })

  it('finds the payment on the network when the wallet sends it but never answers', async () => {
    const { client, network } = fakeNetwork()
    setTimeout(() => network.pay('PAID'), 10)
    await expect(pay(client, silentWallet)).resolves.toBe('PAID')
  })

  it('ignores older payments and payments from someone else', async () => {
    const { client, network } = fakeNetwork()
    network.pay('BEFORE')
    setTimeout(() => network.pay('STRANGER', STRANGER), 5)
    setTimeout(() => network.pay('TOO-SMALL', PAYER, LAMPORTS - 1n), 10)
    setTimeout(() => network.pay('PAID'), 20)
    await expect(pay(client, silentWallet)).resolves.toBe('PAID')
  })

  it('stops at once when the person declines in the wallet', async () => {
    const { client } = fakeNetwork()
    const declined = walletError('declined', -3)
    const onLookingOnNetwork = jest.fn()
    await expect(
      pay(
        client,
        walletAnswering(() => Promise.reject(declined)),
        onLookingOnNetwork,
      ),
    ).rejects.toBe(declined)
    expect(onLookingOnNetwork).not.toHaveBeenCalled()
    expect(practicePaymentProblem(declined)).toBe('You declined the payment in your wallet. Nothing was sent.')
  })

  it('keeps looking after the wallet gives up and finds a payment that arrives late', async () => {
    const { client, network } = fakeNetwork()
    const onLookingOnNetwork = jest.fn(() => setTimeout(() => network.pay('LATE'), 10))
    await expect(
      pay(
        client,
        walletAnswering(() => Promise.reject(TIMEOUT)),
        onLookingOnNetwork,
      ),
    ).resolves.toBe('LATE')
    expect(onLookingOnNetwork).toHaveBeenCalledTimes(1)
    // Once the payment is found, the app stops asking the network.
    const checks = network.heightChecks
    await new Promise((resolve) => setTimeout(resolve, 30))
    expect(network.heightChecks).toBe(checks)
  })

  it('says nothing was paid only after the payment can no longer arrive', async () => {
    const { client, network } = fakeNetwork()
    network.blockHeight = LAST_VALID_BLOCK_HEIGHT + 1n
    const error = await pay(
      client,
      walletAnswering(() => Promise.reject(TIMEOUT)),
    ).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(PracticePaymentMissing)
    expect(practicePaymentProblem(error)).toBe(
      'The wallet did not answer in time. Nothing was paid, so you can try again.',
    )
  })

  it('never says nothing was paid when the network cannot be reached', async () => {
    const { client, network } = fakeNetwork()
    network.lookups = 'unreachable'
    network.blockHeight = 'unreachable'
    const error = await pay(
      client,
      walletAnswering(() => Promise.reject(TIMEOUT)),
    ).catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(PracticePaymentUnchecked)
    expect(practicePaymentProblem(error)).toBe(
      'The app could not check whether the payment went through. Check the internet connection before paying again.',
    )
  })
})
