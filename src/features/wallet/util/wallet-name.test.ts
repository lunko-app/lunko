import { describe, expect, it } from '@jest/globals'

import { walletName } from './wallet-name'

describe('walletName', () => {
  it('turns a slug into the wallet name', () => {
    expect(walletName('phantom-wallet', 'Wallet')).toBe('Phantom')
    expect(walletName('solflare', 'Wallet')).toBe('Solflare')
    expect(walletName('seed_vault-wallet', 'Wallet')).toBe('Seed Vault')
  })

  it('keeps a label written in words', () => {
    expect(walletName('Seed Vault Wallet', 'Wallet')).toBe('Seed Vault Wallet')
    expect(walletName('Main account', 'Wallet')).toBe('Main account')
  })

  it('keeps a lone "wallet" and falls back when there is no label', () => {
    expect(walletName('wallet', 'Гаманець')).toBe('Wallet')
    expect(walletName(undefined, 'Гаманець')).toBe('Гаманець')
    expect(walletName('  ', 'Гаманець')).toBe('Гаманець')
  })
})
