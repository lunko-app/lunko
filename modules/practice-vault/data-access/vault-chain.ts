import {
  type Address,
  address,
  appendTransactionMessageInstructions,
  assertIsTransactionMessageWithSingleSendingSigner,
  compileTransaction,
  createTransactionMessage,
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  pipe,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageFeePayer,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  setTransactionMessageLoadedAccountsDataSizeLimit,
  signAndSendTransactionMessageWithSigners,
  type TransactionSendingSigner,
} from '@solana/kit'

import { waitForConfirmation } from '@/features/chats/util/practice-receipt'
import type { SolanaClient } from '@/features/cluster/data-access/create-solana-client'

import * as S from './squads'
import * as V from './vector'

// The practice vault on the chain: reading its state and sending what the wallet signs. The wallet
// pays every fee and signs every transaction; the app never holds a wallet key.

const CLOCK = address('SysvarC1ock11111111111111111111111111111111')
/** What one signature costs on Solana without a priority fee. */
export const NETWORK_FEE = 5_000n

export interface VaultPlace {
  wallet: Address
  pqAccount: Address
  settings: Address
  vault: Address
}

export interface PayoutRequest {
  index: bigint
  status: S.ProposalStatus
  approvedByWallet: boolean
  approvedByKey: boolean
  /** Cluster time of the last approval, seconds. */
  approvedAt: bigint | null
}

export interface ChainState {
  walletLamports: bigint
  keyAccountExists: boolean
  /** The key account's nonce, which the next post-quantum signature covers. */
  keyNonce: Uint8Array | null
  vault: null | { lamports: bigint; timeLock: number; transactionIndex: bigint; request: PayoutRequest | null }
  /** Cluster time minus this phone's time, seconds. */
  clockOffset: number
}

const fromBase64 = (data: readonly [string, string] | [string, string]) =>
  new Uint8Array(getBase64Encoder().encode(data[0]))

export async function readChain(
  client: SolanaClient,
  place: Pick<VaultPlace, 'wallet' | 'pqAccount'> & Partial<VaultPlace>,
): Promise<ChainState> {
  const keys = [place.pqAccount, CLOCK, ...(place.settings ? [place.settings] : [])]
  const [{ value: accounts }, { value: walletLamports }, vaultLamports] = await Promise.all([
    client.rpc.getMultipleAccounts(keys, { commitment: 'confirmed', encoding: 'base64' }).send(),
    client.rpc.getBalance(place.wallet, { commitment: 'confirmed' }).send(),
    place.vault
      ? client.rpc
          .getBalance(place.vault, { commitment: 'confirmed' })
          .send()
          .then((r) => r.value)
      : Promise.resolve(0n),
  ])
  const [keyAccount, clock, settingsAccount] = accounts
  const clockData = clock ? fromBase64(clock.data) : null
  const clusterNow = clockData ? Number(new DataView(clockData.buffer).getBigInt64(32, true)) : Date.now() / 1000
  const state: ChainState = {
    walletLamports,
    keyAccountExists: keyAccount !== null,
    keyNonce: keyAccount ? V.nonceOf(fromBase64(keyAccount.data)) : null,
    vault: null,
    clockOffset: clusterNow - Date.now() / 1000,
  }
  if (!settingsAccount || !place.settings) return state
  const settings = S.decodeSettings(fromBase64(settingsAccount.data))
  let request: PayoutRequest | null = null
  if (settings.transactionIndex > 0n) {
    const proposalAddress = await S.proposalAddress(place.settings, settings.transactionIndex)
    const { value } = await client.rpc
      .getAccountInfo(proposalAddress, { commitment: 'confirmed', encoding: 'base64' })
      .send()
    if (value) {
      const p = S.decodeProposal(fromBase64(value.data))
      request = {
        index: settings.transactionIndex,
        status: p.status,
        approvedByWallet: p.approved.includes(place.wallet),
        approvedByKey: p.approved.includes(place.pqAccount),
        approvedAt: p.status === 'Approved' ? p.timestamp : null,
      }
    }
  }
  state.vault = {
    lamports: vaultLamports,
    timeLock: settings.timeLock,
    transactionIndex: settings.transactionIndex,
    request,
  }
  return state
}

/** Where the next vault goes: the program's next account index. Someone may take it first, so read it right before. */
export async function nextVaultPlace(client: SolanaClient) {
  const programConfig = await S.programConfigAddress()
  const { value } = await client.rpc
    .getAccountInfo(programConfig, { commitment: 'confirmed', encoding: 'base64' })
    .send()
  if (!value) throw new Error('The vault program is not available')
  const config = S.decodeProgramConfig(fromBase64(value.data))
  const settings = await S.settingsAddress(config.smartAccountIndex + 1n)
  return { programConfig, treasury: config.treasury, settings, vault: await S.vaultAddress(settings) }
}

type Built = { v1: boolean; instructions: V.Ix[] }

async function lifetime(client: SolanaClient) {
  const { context, value } = await client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()
  return { slot: context.slot, blockhash: value }
}

function withLimits<T extends Parameters<typeof setTransactionMessageComputeUnitLimit>[1]>(message: T, v1: boolean): T {
  if (!v1) return message
  // A v1 message carries its own limits; one left out would be zero.
  return pipe(
    message,
    (m) => setTransactionMessageComputeUnitLimit(1_400_000, m),
    (m) => setTransactionMessageLoadedAccountsDataSizeLimit(64 * 1024 * 1024, m),
  ) as T
}

/**
 * What the transaction would take from the wallet, fees and storage included: the chain runs it
 * without signatures and reports the wallet's balance after it. Null when the chain cannot say.
 */
export async function estimateCharge(
  client: SolanaClient,
  wallet: Address,
  { v1, instructions }: Built,
): Promise<bigint | null> {
  try {
    const { blockhash } = await lifetime(client)
    const message = withLimits(
      pipe(
        createTransactionMessage({ version: v1 ? 1 : 0 }),
        (m) => setTransactionMessageFeePayer(wallet, m),
        (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
        (m) => appendTransactionMessageInstructions(instructions, m),
      ),
      v1,
    )
    const wire = getBase64EncodedWireTransaction(compileTransaction(message))
    const [{ value: before }, { value: sim }] = await Promise.all([
      client.rpc.getBalance(wallet, { commitment: 'confirmed' }).send(),
      client.rpc
        .simulateTransaction(wire, {
          accounts: { addresses: [wallet], encoding: 'base64' },
          commitment: 'confirmed',
          encoding: 'base64',
          replaceRecentBlockhash: true,
          sigVerify: false,
        })
        .send(),
    ])
    const after = sim.accounts?.[0]?.lamports
    if (sim.err || after === undefined || after === null) return null
    return before - BigInt(after)
  } catch {
    return null
  }
}

export class WalletDidNotSend extends Error {}
export class NotConfirmed extends Error {}

/** The wallet signs and sends; the app waits until the network confirms it. */
export async function sendWithWallet(
  client: SolanaClient,
  wallet: Address,
  getTransactionSigner: (address: Address, minContextSlot: bigint) => TransactionSendingSigner,
  { v1, instructions }: Built,
): Promise<string> {
  const { slot, blockhash } = await lifetime(client)
  const signer = getTransactionSigner(wallet, slot)
  const message = withLimits(
    pipe(
      createTransactionMessage({ version: v1 ? 1 : 0 }),
      (m) => setTransactionMessageFeePayerSigner(signer, m),
      (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
      (m) => appendTransactionMessageInstructions(instructions, m),
    ),
    v1,
  )
  assertIsTransactionMessageWithSingleSendingSigner(message)
  let signature: string
  try {
    signature = getBase58Decoder().decode(await signAndSendTransactionMessageWithSigners(message))
  } catch (error) {
    throw new WalletDidNotSend(error instanceof Error ? error.message : String(error))
  }
  const confirmation = await waitForConfirmation(client, signature)
  if (confirmation !== 'confirmed') throw new NotConfirmed(confirmation)
  return signature
}
