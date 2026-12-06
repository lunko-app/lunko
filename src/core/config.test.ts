import { afterEach, describe, expect, it, jest } from '@jest/globals'

function loadConfigWith(extra: Record<string, unknown>) {
  jest.doMock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { extra } } }))
  // The mock has to be registered before the module loads, so this import stays a require.
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  return require('./config') as typeof import('./config')
}

describe('core config', () => {
  afterEach(() => {
    jest.resetModules()
  })

  it('uses the https identity origin and its host as the sign-in domain', () => {
    const config = loadConfigWith({ edgeUrl: 'http://localhost:8787/', identityUri: 'https://id.example.org/' })

    expect(config.IDENTITY_URI).toBe('https://id.example.org')
    expect(config.SIGN_IN_DOMAIN).toBe('id.example.org')
    expect(config.EDGE_URL).toBe('http://localhost:8787')
  })

  it('sends Solana RPC through the Lunko Edge proxy', () => {
    const config = loadConfigWith({ edgeUrl: 'https://edge.example.org/', identityUri: 'https://id.example.org' })

    expect(config.EDGE_RPC_URL).toEqual({
      devnet: 'https://edge.example.org/rpc/devnet',
      mainnet: 'https://edge.example.org/rpc/mainnet',
    })
  })

  it('refuses a custom scheme as the wallet identity', () => {
    expect(() => loadConfigWith({ identityUri: 'lunko://app' })).toThrow(/https/)
  })

  it('refuses a missing identity', () => {
    expect(() => loadConfigWith({})).toThrow(/identityUri/)
  })
})
