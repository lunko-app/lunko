import { beforeEach, describe, expect, it, jest } from '@jest/globals'

const mockOpenUrl = jest.fn<(url: string) => Promise<void>>()
const mockLinkingOpen = jest.fn<(url: string) => Promise<void>>()
let mockInShell = false

jest.mock('@tauri-apps/plugin-opener', () => ({ openUrl: (url: string) => mockOpenUrl(url) }), { virtual: true })
jest.mock('react-native', () => ({ Linking: { openURL: (url: string) => mockLinkingOpen(url) } }))
jest.mock('@/adapters/storage/local-store', () => ({ insideDesktopShell: () => mockInShell }))

// Loaded after the stand-ins above exist.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { openSystemUrl } = require('./open-system-url.web') as typeof import('./open-system-url.web')

describe('opening a checked page from the computer', () => {
  beforeEach(() => {
    mockOpenUrl.mockReset()
    mockOpenUrl.mockResolvedValue(undefined)
    mockLinkingOpen.mockReset()
    mockLinkingOpen.mockResolvedValue(undefined)
  })

  it('inside the desktop shell, hands the page to the system browser through the opener plugin', async () => {
    mockInShell = true
    await openSystemUrl('https://www.coingecko.com/en/coins/solana')
    expect(mockOpenUrl).toHaveBeenCalledWith('https://www.coingecko.com/en/coins/solana')
    expect(mockLinkingOpen).not.toHaveBeenCalled()
  })

  it('in a plain browser, opens a new tab as before', async () => {
    mockInShell = false
    await openSystemUrl('https://lunko.app')
    expect(mockLinkingOpen).toHaveBeenCalledWith('https://lunko.app')
    expect(mockOpenUrl).not.toHaveBeenCalled()
  })

  it('passes a refusal of the shell on, so openExternal can answer false', async () => {
    mockInShell = true
    mockOpenUrl.mockRejectedValue(new Error('not allowed by the scope'))
    await expect(openSystemUrl('https://example.org')).rejects.toThrow()
  })
})
