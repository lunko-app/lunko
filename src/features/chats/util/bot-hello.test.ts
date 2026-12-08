import { describe, expect, it } from '@jest/globals'

import { botHello, isBotHello } from '@/features/chats/util/bot-hello'
import { readHello } from '@/features/chats/util/invite'

describe('the hello to Mia', () => {
  it('says the network the app is in', () => {
    expect(botHello('solana:devnet')).toBe('lunko://hello/solana-devnet')
    expect(botHello('solana:mainnet')).toBe('lunko://hello/solana')
  })

  it('names the language the person reads, so Mia picks hers', () => {
    expect(botHello('solana:devnet', 'uk')).toBe('lunko://hello/solana-devnet?lang=uk')
    expect(botHello('solana:mainnet', 'en-GB')).toBe('lunko://hello/solana?lang=en-GB')
    // Anything that is not a language code is left out rather than sent.
    expect(botHello('solana:devnet', 'uk&x=1')).toBe('lunko://hello/solana-devnet')
    expect(botHello('solana:devnet', '')).toBe('lunko://hello/solana-devnet')
  })

  it('is recognised in both networks and nowhere else', () => {
    expect(isBotHello('lunko://hello/solana')).toBe(true)
    expect(isBotHello('lunko://hello/solana-devnet')).toBe(true)
    expect(isBotHello(' lunko://hello/solana\n')).toBe(true)
    expect(isBotHello('lunko://hello/solana-testnet')).toBe(false)
    expect(isBotHello('lunko://hello/solana?x=1')).toBe(false)
    expect(isBotHello('lunko://hello/solana-devnet?lang=uk')).toBe(true)
    expect(isBotHello('lunko://hello/solana?lang=en-GB')).toBe(true)
    expect(isBotHello('lunko://hello/solana?lang=u')).toBe(false)
    expect(isBotHello('lunko://hello/solana?lang=uk&x=1')).toBe(false)
    expect(isBotHello('👋')).toBe(false)
    expect(isBotHello('lunko://hello?h=anna&c=0123456789abcdef')).toBe(false)
  })

  it('is never read as an invite hello', () => {
    expect(readHello('lunko://hello/solana')).toBeNull()
    expect(readHello('lunko://hello/solana-devnet')).toBeNull()
    expect(readHello('lunko://hello/solana-devnet?lang=uk')).toBeNull()
  })
})
