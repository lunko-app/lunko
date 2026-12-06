import { describe, expect, it } from '@jest/globals'
import {
  address,
  appendTransactionMessageInstructions,
  type Blockhash,
  compileTransactionMessage,
  createTransactionMessage,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  type TransactionSendingSigner,
} from '@solana/kit'

import {
  ASSOCIATED_TOKEN_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  findAssociatedTokenAddress,
  paymentInstructions,
  SYSTEM_PROGRAM,
  TOKEN_PROGRAM,
} from './payment-instructions'

const PAYER = address('3U1ed44gPk8b3foSZhA83whtwmFThHYYii4BkLTw9x4d')
const RECIPIENT = address('J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh')
const REFERENCE = address('9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM')
const USDC = address('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
const MEMO_PROGRAMS = ['MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr', 'Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo']

const signer: TransactionSendingSigner = {
  address: PAYER,
  signAndSendTransactions: async () => [],
}

async function compile(instructions: Awaited<ReturnType<typeof paymentInstructions>>) {
  const message = pipe(
    createTransactionMessage({ version: 0 }),
    (draft) => setTransactionMessageFeePayerSigner(signer, draft),
    (draft) =>
      setTransactionMessageLifetimeUsingBlockhash(
        { blockhash: 'EETubP5AKHgjPAhzPAFcb8BAY1hMH639CWCFTqi3hq1k' as Blockhash, lastValidBlockHeight: 100n },
        draft,
      ),
    (draft) => appendTransactionMessageInstructions(instructions, draft),
  )
  return compileTransactionMessage(message)
}

const u64At = (data: Uint8Array, offset: number) =>
  data.slice(offset, offset + 8).reduceRight((sum, byte) => (sum << 8n) | BigInt(byte), 0n)

describe('payment composition (A-06)', () => {
  it('pays a token with compute budget, create-ATA-idempotent and TransferChecked carrying the reference', async () => {
    const instructions = await paymentInstructions({
      amount: 5_000_000n,
      asset: { decimals: 6, kind: 'token', mint: USDC, tokenProgram: TOKEN_PROGRAM },
      payer: signer,
      recipient: RECIPIENT,
      references: [REFERENCE],
    })
    expect(instructions.map((item) => item.programAddress)).toEqual([
      COMPUTE_BUDGET_PROGRAM,
      COMPUTE_BUDGET_PROGRAM,
      ASSOCIATED_TOKEN_PROGRAM,
      TOKEN_PROGRAM,
    ])
    const [limit, price, createAta, transfer] = instructions
    expect(limit?.data?.[0]).toBe(2)
    expect(price?.data?.[0]).toBe(3)
    expect(createAta?.data).toEqual(Uint8Array.of(1))
    const recipientAta = await findAssociatedTokenAddress(RECIPIENT, USDC, TOKEN_PROGRAM)
    expect(createAta?.accounts?.[1]?.address).toBe(recipientAta)
    expect(createAta?.accounts?.[2]?.address).toBe(RECIPIENT)

    // TransferChecked: opcode 12, the amount, the decimals from the mint.
    expect(transfer?.data?.[0]).toBe(12)
    expect(u64At(transfer?.data as Uint8Array, 1)).toBe(5_000_000n)
    expect(transfer?.data?.[9]).toBe(6)
    expect(transfer?.data?.length).toBe(10)
    expect(transfer?.accounts?.map((account) => account.address)).toEqual([
      await findAssociatedTokenAddress(PAYER, USDC, TOKEN_PROGRAM),
      USDC,
      recipientAta,
      PAYER,
      REFERENCE,
    ])
    // The reference is a read-only key that signs nothing (AccountRole.READONLY = 0).
    expect(transfer?.accounts?.[4]?.role).toBe(0)

    const compiled = await compile(instructions)
    expect(compiled.version).toBe(0)
    expect('addressTableLookups' in compiled ? (compiled.addressTableLookups ?? []) : []).toHaveLength(0)
    for (const memo of MEMO_PROGRAMS) expect(compiled.staticAccounts).not.toContain(memo)
    expect(compiled.header.numSignerAccounts).toBe(1)
  })

  it('pays SOL with a System transfer that carries the reference and no memo', async () => {
    const instructions = await paymentInstructions({
      amount: 1_000_000n,
      asset: { kind: 'sol' },
      payer: signer,
      recipient: RECIPIENT,
      references: [REFERENCE],
    })
    expect(instructions.map((item) => item.programAddress)).toEqual([
      COMPUTE_BUDGET_PROGRAM,
      COMPUTE_BUDGET_PROGRAM,
      SYSTEM_PROGRAM,
    ])
    const transfer = instructions[2]
    expect(Array.from(transfer?.data?.slice(0, 4) ?? [])).toEqual([2, 0, 0, 0])
    expect(u64At(transfer?.data as Uint8Array, 4)).toBe(1_000_000n)
    expect(transfer?.accounts?.map((account) => account.address)).toEqual([PAYER, RECIPIENT, REFERENCE])
    expect(transfer?.accounts?.[2]?.role).toBe(0)

    const compiled = await compile(instructions)
    for (const memo of MEMO_PROGRAMS) expect(compiled.staticAccounts).not.toContain(memo)
  })

  it('refuses a zero amount', async () => {
    await expect(
      paymentInstructions({ amount: 0n, asset: { kind: 'sol' }, payer: signer, recipient: RECIPIENT, references: [] }),
    ).rejects.toThrow()
  })
})
