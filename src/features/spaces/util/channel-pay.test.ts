import { describe, expect, it } from '@jest/globals'
import { AccountRole, address, createNoopSigner } from '@solana/kit'

import {
  ASSOCIATED_TOKEN_PROGRAM,
  COMPUTE_BUDGET_PROGRAM,
  findAssociatedTokenAddress,
  SYSTEM_PROGRAM,
  TOKEN_2022_PROGRAM,
  TOKEN_PROGRAM,
} from '@/features/pay/util/payment-instructions'
import { TOKENIZED_STOCKS } from '@/features/market/util/regulated-issuers'
import {
  assertHardwareWalletSafeChannelPayment,
  buildChannelSubscriptionInstructions,
  computeSubscriptionExpiryMs,
  evaluateSubscriptionState,
  isTokenizedStockPayMint,
  makePaidSolanaPayConfig,
  MEMO_V1_PROGRAM,
  readChannelPrice,
  NVDAX_MAINNET_MINT,
  RENEWAL_REMINDER_WINDOW_MS,
  resolveChannelPaymentVerdict,
  SKR_MAINNET_MINT,
  SPACE_PAY_ASSETS,
  STOCK_SYMBOL_BY_MINT,
} from '@/features/spaces/util/channel-pay'

// Made-up addresses: no real person, issuer or mint.
const CREATOR_WALLET = 'GNkvSiDmUbehZ1kF2GNn7PPQgzhRm96mz4oowWpHvnxT'
const PAYER_WALLET = address('EqUvF5wGCK7x6yBAH4hxQTPUDQtvVu5zE1a4G7zY3QL1')
const REFERENCE_KEY = address('3D2EqpjseD7chQx5Q7z1Vx4RMgVtPo9mtK22tLCJp8Nx')

describe('the stocks named by address', () => {
  it('names only addresses the issuers published: the chat command buys by this table', () => {
    expect(Object.keys(STOCK_SYMBOL_BY_MINT).filter((mint) => !TOKENIZED_STOCKS.has(mint))).toEqual([])
  })
})

describe('paid closed channel Solana Pay builder & lifecycle', () => {
  it('builds direct non-custodial TransferChecked + Solana Pay reference for SKR without Memo', async () => {
    const config = makePaidSolanaPayConfig({
      assetCode: 'SKR',
      creatorWallet: CREATOR_WALLET,
      humanAmount: '100',
      periodDays: 30,
    })
    expect(config.amount).toBe('100000000')
    expect(config.mint).toBe(SKR_MAINNET_MINT)

    const instructions = await buildChannelSubscriptionInstructions({
      config,
      payer: createNoopSigner(PAYER_WALLET),
      reference: REFERENCE_KEY,
    })

    expect(instructions).toHaveLength(4)
    expect(instructions[0].programAddress).toBe(COMPUTE_BUDGET_PROGRAM)
    expect(instructions[1].programAddress).toBe(COMPUTE_BUDGET_PROGRAM)
    expect(instructions[2].programAddress).toBe(ASSOCIATED_TOKEN_PROGRAM)
    expect(instructions[3].programAddress).toBe(TOKEN_PROGRAM)

    // TransferChecked discriminator is 12, followed by u64 little-endian amount + u8 decimals (6).
    expect(instructions[3].data?.[0]).toBe(12)
    expect(instructions[3].data?.[9]).toBe(6)

    const expectedCreatorAta = await findAssociatedTokenAddress(
      address(CREATOR_WALLET),
      address(SKR_MAINNET_MINT),
      TOKEN_PROGRAM,
    )
    const accounts = instructions[3].accounts ?? []
    expect(accounts[2]?.address).toBe(expectedCreatorAta)
    expect(accounts[4]).toEqual({ address: REFERENCE_KEY, role: AccountRole.READONLY })
  })

  it('supports tokenized stock NVDAx on Token-2022 and marks it as a regulated claim-on-issuer asset', async () => {
    expect(SPACE_PAY_ASSETS.NVDAx.isTokenizedStock).toBe(true)
    expect(isTokenizedStockPayMint(NVDAX_MAINNET_MINT)).toBe(true)
    expect(isTokenizedStockPayMint(SKR_MAINNET_MINT)).toBe(false)

    const config = makePaidSolanaPayConfig({
      assetCode: 'NVDAx',
      creatorWallet: CREATOR_WALLET,
      humanAmount: '0.03',
      periodDays: 30,
    })
    expect(config.amount).toBe('3000000')

    const instructions = await buildChannelSubscriptionInstructions({
      config,
      payer: createNoopSigner(PAYER_WALLET),
      reference: REFERENCE_KEY,
    })
    expect(instructions[3].programAddress).toBe(TOKEN_2022_PROGRAM)
    expect(instructions[3].data?.[0]).toBe(12)
  })

  it('supports native SOL subscription transfers with Solana Pay reference and rejects Memo programs', async () => {
    const config = makePaidSolanaPayConfig({
      assetCode: 'SOL',
      creatorWallet: CREATOR_WALLET,
      humanAmount: '0.04',
      periodDays: 30,
    })
    const instructions = await buildChannelSubscriptionInstructions({
      config,
      payer: createNoopSigner(PAYER_WALLET),
      reference: REFERENCE_KEY,
    })
    expect(instructions).toHaveLength(3)
    expect(instructions[2].programAddress).toBe(SYSTEM_PROGRAM)
    expect(instructions[2].accounts?.[1]?.address).toBe(address(CREATOR_WALLET))
    expect(instructions[2].accounts?.[2]).toEqual({ address: REFERENCE_KEY, role: AccountRole.READONLY })

    expect(() =>
      assertHardwareWalletSafeChannelPayment([
        ...instructions,
        { data: new Uint8Array(), programAddress: MEMO_V1_PROGRAM },
      ]),
    ).toThrow(/Memo/)
  })

  it('transitions subscription through active → expiring_soon → expired while keeping cached history readable', () => {
    const paidAt = Date.UTC(2026, 11, 11, 12, 0, 0)
    const expiresAt = computeSubscriptionExpiryMs(paidAt, 30)
    expect(expiresAt).not.toBeNull()

    const record = {
      assetCode: 'SKR' as const,
      conversationId: 'space-seeker-research-channel',
      expiresAtMs: expiresAt,
      humanAmount: '100',
      paidAtMs: paidAt,
      reference: String(REFERENCE_KEY),
      signature: '5'.repeat(88),
    }

    expect(evaluateSubscriptionState(null, paidAt)).toEqual({
      canReadCachedHistory: false,
      canReceiveNewPosts: false,
      expiresAtMs: null,
      phase: 'unsubscribed',
      showOneTapRenewal: false,
    })

    const active = evaluateSubscriptionState(record, paidAt + 24 * 60 * 60 * 1_000)
    expect(active.phase).toBe('active')
    expect(active.canReceiveNewPosts).toBe(true)
    expect(active.canReadCachedHistory).toBe(true)
    expect(active.showOneTapRenewal).toBe(false)

    const expiringSoon = evaluateSubscriptionState(record, expiresAt! - RENEWAL_REMINDER_WINDOW_MS + 1_000)
    expect(expiringSoon.phase).toBe('expiring_soon')
    expect(expiringSoon.canReceiveNewPosts).toBe(true)
    expect(expiringSoon.showOneTapRenewal).toBe(true)

    const expired = evaluateSubscriptionState(record, expiresAt! + 1_000)
    expect(expired.phase).toBe('expired')
    expect(expired.canReceiveNewPosts).toBe(false)
    expect(expired.canReadCachedHistory).toBe(true)
    expect(expired.showOneTapRenewal).toBe(true)

    // Early renewal extends from current expiry, never clipping remaining paid days.
    const renewedExpiry = computeSubscriptionExpiryMs(expiresAt! - 2 * 24 * 60 * 60 * 1_000, 30, expiresAt)
    expect(renewedExpiry).toBe(expiresAt! + 30 * 24 * 60 * 60 * 1_000)
  })

  it('never unlocks paid channel access on confirmation timeout unless chain settlement confirms', async () => {
    await expect(resolveChannelPaymentVerdict('confirmed', async () => 'waiting')).resolves.toBe('confirmed')
    await expect(resolveChannelPaymentVerdict('failed', async () => 'confirmed')).resolves.toBe('failed')
    await expect(resolveChannelPaymentVerdict('timeout', async () => 'waiting')).resolves.toBe('waiting')
    await expect(resolveChannelPaymentVerdict('timeout', async () => 'expired')).resolves.toBe('expired')
    await expect(resolveChannelPaymentVerdict('timeout', async () => 'failed')).resolves.toBe('failed')
    await expect(resolveChannelPaymentVerdict('timeout', async () => 'confirmed')).resolves.toBe('confirmed')
  })
})

describe('the channel price as the creator types it', () => {
  it('reads a comma and a point as the decimal mark', () => {
    expect(readChannelPrice('0,1', 6)).toEqual({ humanAmount: '0.1', units: 100_000n })
    expect(readChannelPrice('0.1', 6)).toEqual({ humanAmount: '0.1', units: 100_000n })
  })

  it('reads group marks the way people write them', () => {
    expect(readChannelPrice('1 234,5', 6)).toEqual({ humanAmount: '1234.5', units: 1_234_500_000n })
    expect(readChannelPrice('1,234.56', 6)).toEqual({ humanAmount: '1234.56', units: 1_234_560_000n })
  })

  it('refuses garbage, zero and more decimals than the token has', () => {
    for (const text of ['', 'abc', '1,2,3.4.5', '0', '0,0', '-1', '1e3', '12 34']) {
      expect(readChannelPrice(text, 6)).toBeNull()
    }
    expect(readChannelPrice('0,0000001', 6)).toBeNull()
    expect(readChannelPrice('0,000001', 6)).toEqual({ humanAmount: '0.000001', units: 1n })
    expect(readChannelPrice('0,5', 0)).toBeNull()
  })

  it('builds the same paid config from a Ukrainian and an English price', () => {
    const uk = makePaidSolanaPayConfig({
      assetCode: 'USDC',
      creatorWallet: CREATOR_WALLET,
      humanAmount: '0,1',
      periodDays: 30,
    })
    const en = makePaidSolanaPayConfig({
      assetCode: 'USDC',
      creatorWallet: CREATOR_WALLET,
      humanAmount: '0.1',
      periodDays: 30,
    })
    expect(uk.amount).toBe('100000')
    expect(uk).toEqual(en)
    expect(() =>
      makePaidSolanaPayConfig({ assetCode: 'USDC', creatorWallet: CREATOR_WALLET, humanAmount: 'ten', periodDays: 30 }),
    ).toThrow()
  })
})
