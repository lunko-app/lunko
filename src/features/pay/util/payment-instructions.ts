import {
  type AccountMeta,
  AccountRole,
  type AccountSignerMeta,
  address,
  type Address,
  getAddressEncoder,
  getProgramDerivedAddress,
  type Instruction,
  type TransactionSigner,
} from '@solana/kit'

// A payment that a hardware wallet can show instead of asking for blind signing (A-06, W-08):
// compute budget, create-ATA-idempotent and `TransferChecked` for a token, a plain System transfer
// for SOL. No lookup tables and no Memo; the Solana Pay `reference` rides on the transfer as a
// read-only key, so the payment can be found on the chain without trusting the wallet's answer.

export const SYSTEM_PROGRAM = address('11111111111111111111111111111111')
export const TOKEN_PROGRAM = address('TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA')
export const TOKEN_2022_PROGRAM = address('TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb')
export const ASSOCIATED_TOKEN_PROGRAM = address('ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL')
export const COMPUTE_BUDGET_PROGRAM = address('ComputeBudget111111111111111111111111111111')

type PaymentAccount = AccountMeta | AccountSignerMeta
/** An instruction whose signer accounts carry the wallet's signer, so the transaction finds it. */
export type PaymentInstruction = Instruction<string, readonly PaymentAccount[]>

const COMPUTE_UNIT_LIMIT = 2
const COMPUTE_UNIT_PRICE = 3
const SYSTEM_TRANSFER = 2
const ATA_CREATE_IDEMPOTENT = 1
const TOKEN_TRANSFER_CHECKED = 12

/** Enough for create-ATA plus `TransferChecked`, and for a SOL transfer, with room to spare. */
export const TOKEN_PAYMENT_COMPUTE_UNITS = 60_000
export const SOL_PAYMENT_COMPUTE_UNITS = 3_000
/** A modest priority price; at 60 000 units it is 6 000 lamports. */
export const COMPUTE_UNIT_PRICE_MICRO_LAMPORTS = 100_000n

function littleEndian(value: bigint, bytes: number): Uint8Array {
  const out = new Uint8Array(bytes)
  let rest = value
  for (let index = 0; index < bytes; index += 1) {
    out[index] = Number(rest & 0xffn)
    rest >>= 8n
  }
  return out
}

function bytes(...parts: (number | Uint8Array)[]): Uint8Array {
  const chunks = parts.map((part) => (typeof part === 'number' ? Uint8Array.of(part) : part))
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0))
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

const readOnly = (key: Address): PaymentAccount => ({ address: key, role: AccountRole.READONLY })

export function setComputeUnitLimit(units: number): PaymentInstruction {
  return {
    data: bytes(COMPUTE_UNIT_LIMIT, littleEndian(BigInt(units), 4)),
    programAddress: COMPUTE_BUDGET_PROGRAM,
  }
}

export function setComputeUnitPrice(microLamports: bigint): PaymentInstruction {
  return {
    data: bytes(COMPUTE_UNIT_PRICE, littleEndian(microLamports, 8)),
    programAddress: COMPUTE_BUDGET_PROGRAM,
  }
}

export async function findAssociatedTokenAddress(
  owner: Address,
  mint: Address,
  tokenProgram: Address,
): Promise<Address> {
  const encoder = getAddressEncoder()
  const [ata] = await getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM,
    seeds: [encoder.encode(owner), encoder.encode(tokenProgram), encoder.encode(mint)],
  })
  return ata
}

export function createAssociatedTokenIdempotent({
  ata,
  mint,
  owner,
  payer,
  tokenProgram,
}: {
  ata: Address
  mint: Address
  owner: Address
  payer: TransactionSigner
  tokenProgram: Address
}): PaymentInstruction {
  return {
    accounts: [
      { address: payer.address, role: AccountRole.WRITABLE_SIGNER, signer: payer },
      { address: ata, role: AccountRole.WRITABLE },
      readOnly(owner),
      readOnly(mint),
      readOnly(SYSTEM_PROGRAM),
      readOnly(tokenProgram),
    ],
    data: Uint8Array.of(ATA_CREATE_IDEMPOTENT),
    programAddress: ASSOCIATED_TOKEN_PROGRAM,
  }
}

export function transferChecked({
  amount,
  authority,
  decimals,
  destination,
  mint,
  references,
  source,
  tokenProgram,
}: {
  amount: bigint
  authority: TransactionSigner
  decimals: number
  destination: Address
  mint: Address
  references: readonly Address[]
  source: Address
  tokenProgram: Address
}): PaymentInstruction {
  return {
    accounts: [
      { address: source, role: AccountRole.WRITABLE },
      readOnly(mint),
      { address: destination, role: AccountRole.WRITABLE },
      { address: authority.address, role: AccountRole.READONLY_SIGNER, signer: authority },
      ...references.map(readOnly),
    ],
    data: bytes(TOKEN_TRANSFER_CHECKED, littleEndian(amount, 8), decimals),
    programAddress: tokenProgram,
  }
}

export function transferSol({
  from,
  lamports,
  references,
  to,
}: {
  from: TransactionSigner
  lamports: bigint
  references: readonly Address[]
  to: Address
}): PaymentInstruction {
  return {
    accounts: [
      { address: from.address, role: AccountRole.WRITABLE_SIGNER, signer: from },
      { address: to, role: AccountRole.WRITABLE },
      ...references.map(readOnly),
    ],
    data: bytes(littleEndian(BigInt(SYSTEM_TRANSFER), 4), littleEndian(lamports, 8)),
    programAddress: SYSTEM_PROGRAM,
  }
}

export type PaymentAsset = { kind: 'sol' } | { kind: 'token'; decimals: number; mint: Address; tokenProgram: Address }

/** The instructions of one payment, in the order the wallet shows them. */
export async function paymentInstructions({
  amount,
  asset,
  payer,
  recipient,
  references,
}: {
  /** In base units: lamports for SOL, the mint's smallest unit for a token. */
  amount: bigint
  asset: PaymentAsset
  payer: TransactionSigner
  recipient: Address
  references: readonly Address[]
}): Promise<PaymentInstruction[]> {
  if (amount <= 0n) throw new Error('A payment needs an amount above zero.')
  if (asset.kind === 'sol') {
    return [
      setComputeUnitLimit(SOL_PAYMENT_COMPUTE_UNITS),
      setComputeUnitPrice(COMPUTE_UNIT_PRICE_MICRO_LAMPORTS),
      transferSol({ from: payer, lamports: amount, references, to: recipient }),
    ]
  }
  const [source, destination] = await Promise.all([
    findAssociatedTokenAddress(payer.address, asset.mint, asset.tokenProgram),
    findAssociatedTokenAddress(recipient, asset.mint, asset.tokenProgram),
  ])
  return [
    setComputeUnitLimit(TOKEN_PAYMENT_COMPUTE_UNITS),
    setComputeUnitPrice(COMPUTE_UNIT_PRICE_MICRO_LAMPORTS),
    createAssociatedTokenIdempotent({
      ata: destination,
      mint: asset.mint,
      owner: recipient,
      payer,
      tokenProgram: asset.tokenProgram,
    }),
    transferChecked({
      amount,
      authority: payer,
      decimals: asset.decimals,
      destination,
      mint: asset.mint,
      references,
      source,
      tokenProgram: asset.tokenProgram,
    }),
  ]
}
