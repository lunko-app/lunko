import { describe, expect, it } from '@jest/globals'
import { readFileSync } from 'fs'
import { join } from 'path'

// "My money" on the Money screen: every token the wallet holds, under one
// Veil. These tests read the card's source: they prove the pieces are in its tree, not how it looks;
// the look is checked on the device.

const SRC = join(__dirname, '..', '..')

function source(path: string): string {
  return readFileSync(join(SRC, path), 'utf8')
}

const FUNDS = 'features/wallet/ui/money-ui-funds.tsx'

describe('My money on the Money screen', () => {
  it('reads every token the wallet holds on real money and lists them beside SOL', () => {
    const text = source(FUNDS)
    expect(text).toContain('useWalletTokens(account.address, !practice)')
    expect(text).toContain('<MoneyUiHoldings holdings={holdings} prices={prices} />')
  })

  it('keeps every amount and «≈» under one Veil: veiled, no sum shows', () => {
    const text = source(FUNDS)
    expect(text).toContain('revealed={shown}')
    // The «≈» line of SOL stands only when the Veil is cleared; so do the tokens and the sources.
    expect(text).not.toContain('<PayUiFiatLine')
    expect(text).toContain('shown && sol ?')
    expect(text).toContain('{shown && !practice ? (')
    expect(text).toContain('<MoneyUiSources estimates={[sol, ...estimatesOf(prices)]} />')
  })

  it('pulling down on Money refreshes the tokens and their prices too', () => {
    const text = source('features/wallet/money-feature-home.tsx')
    for (const key of ['wallet-tokens', 'market-token', 'coin-prices']) {
      expect(text).toContain(`queryClient.invalidateQueries({ queryKey: ['${key}'] })`)
    }
  })

  it('opens a token’s Living Card on a tap, where its risk signals stand, only while Market is on', () => {
    const text = source('features/wallet/ui/money-ui-holdings.tsx')
    expect(text).toContain("kind: 'token'")
    expect(text).toContain('const openAsset = useOpenAsset()')
    expect(text).toContain('disabled={!openAsset}')
  })
})
