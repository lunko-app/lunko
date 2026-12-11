import { describe, expect, it } from '@jest/globals'

import {
  assertCanHoldMoneyKeys,
  CompanionMoneyKeyForbiddenError,
  createCompanionSignRequest,
  getDeviceRolePolicy,
  isCompanionSignRequestExpired,
  parseCompanionSignRequest,
  resolveDeviceRole,
  serializeCompanionSignRequest,
} from './device-role'

describe('Seam (7) — Device role and companion sign request envelope', () => {
  it('permits money signing on phone_signer and strictly forbids money keys on companion_no_money_keys', () => {
    expect(resolveDeviceRole({ desktop: false, flavor: 'seeker' })).toBe('phone_signer')
    expect(getDeviceRolePolicy('phone_signer')).toEqual({
      canHoldMessagingKeys: true,
      canHoldMoneyKeys: true,
      defaultSignRoute: 'local_wallet',
      role: 'phone_signer',
    })
    expect(() => assertCanHoldMoneyKeys('phone_signer', 'local_mwa_spend')).not.toThrow()

    expect(resolveDeviceRole({ desktop: true, flavor: 'seeker' })).toBe('companion_no_money_keys')
    expect(resolveDeviceRole({ desktop: false, flavor: 'desktop' })).toBe('companion_no_money_keys')
    const companionPolicy = getDeviceRolePolicy('companion_no_money_keys')
    expect(companionPolicy.canHoldMoneyKeys).toBe(false)
    expect(companionPolicy.canHoldMessagingKeys).toBe(true)

    for (const op of ['store_spend_key', 'import_spend_key', 'local_mwa_spend'] as const) {
      expect(() => assertCanHoldMoneyKeys('companion_no_money_keys', op)).toThrow(CompanionMoneyKeyForbiddenError)
    }
  })

  it('creates, serializes, validates and expires v1 CompanionSignRequest envelopes', () => {
    const nowMs = Date.parse('2026-12-11T18:00:00.000Z')
    const envelope = createCompanionSignRequest({
      cluster: 'solana:mainnet',
      kind: 'transfer',
      nowMs,
      requestId: 'req-desktop-001',
      summary: {
        actionLabel: 'Send to Olena',
        amountDisplay: '25 USDC',
        networkFeeLamports: '5000',
        recipientLabel: 'Olena (@olena_ua)',
      },
      ttlMs: 120_000,
      unsignedTxBase64: 'AQABAgMEBQYHCAkKCwwNDg8=',
    })

    expect(envelope.v).toBe(1)
    expect(isCompanionSignRequestExpired(envelope, nowMs + 60_000)).toBe(false)
    expect(isCompanionSignRequestExpired(envelope, nowMs + 120_000)).toBe(true)

    const roundTripped = parseCompanionSignRequest(serializeCompanionSignRequest(envelope))
    expect(roundTripped).toEqual(envelope)

    expect(() => parseCompanionSignRequest('{"v":2}')).toThrow(/Unsupported CompanionSignRequest version/)
    expect(() =>
      createCompanionSignRequest({
        cluster: 'solana:mainnet',
        kind: 'swap',
        requestId: 'bad-b64',
        summary: { actionLabel: 'Swap', amountDisplay: '1 SOL' },
        unsignedTxBase64: 'not base64 $$$',
      }),
    ).toThrow(/base64/)
  })
})
