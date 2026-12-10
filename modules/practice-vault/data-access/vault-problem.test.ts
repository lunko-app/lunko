import { describe, expect, it } from '@jest/globals'

import { PRACTICE_VAULT_COPY } from '../practice-vault-copy'
import { NotConfirmed, WalletDidNotSend } from './vault-chain'
import { problemOf, type VaultProblem, withNetworkHint } from './vault-problem'

describe('what a failed step of the vault says', () => {
  it('reads every refusal by the wallet as one problem, its network one included', () => {
    // On the Seeker of 10.12 the wallet's network refusal reached the app only as a closed sheet.
    expect(problemOf(new WalletDidNotSend('java.util.concurrent.CancellationException'))).toBe('wallet')
    expect(problemOf(new WalletDidNotSend('User rejected the request'))).toBe('wallet')
    expect(problemOf(new NotConfirmed('timeout'))).toBe('notConfirmed')
    expect(problemOf(new Error('custom program error: TimeLockNotReleased'))).toBe('tooEarly')
    expect(problemOf(new Error('insufficient practice money'))).toBe('notEnough')
    expect(problemOf('something else')).toBe('generic')
  })

  it('puts the (i) on switching the wallet’s network beside the wallet’s refusal only', () => {
    const all: VaultProblem[] = ['wallet', 'notConfirmed', 'tooEarly', 'notEnough', 'generic']
    expect(all.filter(withNetworkHint)).toEqual(['wallet'])
    expect(withNetworkHint(null)).toBe(false)
  })

  it('keeps the refusal’s words and names the wallet’s menu item Devnet under the (i) alone', () => {
    const { en, uk } = PRACTICE_VAULT_COPY
    expect(uk.problem.wallet).toBe('Гаманець не підписав. Спробуй ще раз')
    expect(uk.networkHint.body).toContain('Налаштування → Мережа → Devnet')
    expect(en.networkHint.body).toContain('Settings → Network → Devnet')
    for (const copy of [en, uk]) {
      const { networkHint, ...rest } = copy
      expect(networkHint.title).not.toMatch(/devnet/i)
      // The network's name stands nowhere else among the vault's words (B-09, C-132).
      expect(JSON.stringify(rest)).not.toMatch(/devnet/i)
    }
  })
})
