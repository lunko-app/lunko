import { describe, expect, it } from '@jest/globals'

import { readLensInput } from './lens-input'

const BONK = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
const WIF = 'EKpQGSJtjMFqKZ9KQanSqYXRcF8fBopzLHYxdM65zcjm'
const SOL = 'So11111111111111111111111111111111111111112'
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'

const addresses = (raw: string) => {
  const result = readLensInput(raw)
  return result.kind === 'addresses' ? result.addresses : result.kind
}

describe('the Lens reads one input three ways', () => {
  it('opens a bare contract address, pasted or scanned', () => {
    expect(addresses(BONK)).toEqual([BONK])
    expect(addresses(`  ${BONK}\n`)).toEqual([BONK])
  })

  it('reads our own asset link and a Solana Pay link', () => {
    expect(addresses(`lunko://asset/solana/${BONK}`)).toEqual([BONK])
    expect(addresses(`solana:${WIF}?amount=1&spl-token=${BONK}`)).toEqual([BONK])
    expect(addresses(`solana:${WIF}`)).toEqual([WIF])
    expect(addresses('solana:not-an-address')).toBe('nothing')
  })

  it('takes the token from links of known sites', () => {
    expect(addresses(`https://solscan.io/token/${BONK}`)).toEqual([BONK])
    expect(addresses(`https://birdeye.so/token/${BONK}?chain=solana`)).toEqual([BONK])
    expect(addresses(`https://birdeye.so/solana/token/${BONK}`)).toEqual([BONK])
    expect(addresses(`https://pump.fun/coin/${BONK}`)).toEqual([BONK])
    expect(addresses(`https://jup.ag/tokens/${BONK}`)).toEqual([BONK])
    expect(addresses(`https://www.phantom.com/tokens/solana/${BONK}`)).toEqual([BONK])
    expect(addresses(`https://explorer.solana.com/address/${BONK}`)).toEqual([BONK])
  })

  it('picks the token, not the money paid with, from a swap link', () => {
    expect(addresses(`https://jup.ag/swap/${SOL}-${BONK}`)).toEqual([BONK])
    expect(addresses(`https://jup.ag/swap?sell=${USDC}&buy=${WIF}`)).toEqual([WIF])
    expect(addresses(`https://raydium.io/swap/?inputMint=sol&outputMint=${BONK}`)).toEqual([BONK])
  })

  it('reads a shared post: the labelled address first, tracking parameters ignored', () => {
    const post = `New listing 🚀 check ${WIF} vs\nCA: ${BONK}\nhttps://x.com/someone/status/1?s=20&t=abc`
    expect(addresses(post)).toEqual([BONK, WIF])
  })

  it('says a pool link points to a pool, and a ticker needs the address', () => {
    expect(readLensInput(`https://dexscreener.com/solana/${WIF}`)).toEqual({ kind: 'pool' })
    expect(readLensInput('Everyone is talking about $bonk today')).toEqual({ kind: 'ticker', symbol: 'BONK' })
    expect(readLensInput('BONK')).toEqual({ kind: 'ticker', symbol: 'BONK' })
  })

  it('finds nothing in ordinary text, a post link without an address, or a broken address', () => {
    expect(readLensInput('see you at 7')).toEqual({ kind: 'nothing' })
    expect(readLensInput('https://x.com/someone/status/1234567890')).toEqual({ kind: 'nothing' })
    expect(readLensInput(`${BONK.slice(0, 30)}0OIl`)).toEqual({ kind: 'nothing' })
    expect(readLensInput('')).toEqual({ kind: 'nothing' })
  })
})
