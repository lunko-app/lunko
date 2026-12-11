import { describe, expect, it } from '@jest/globals'

import { CHECK_EXAMPLES, parseCheckCommand, presetMatches } from '@/features/chats/util/check-command'

const SKR_MINT = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'
const NVDAX_MINT = 'Xsc9qvGR1efVDFGLrVsmkzv3qi45LTBjeUKSPmx9qEh'
const SOL_MINT = 'So11111111111111111111111111111111111111112'

describe('parseCheckCommand (T-223 local composer parser)', () => {
  it('recognises English, Ukrainian, @lunko and multilingual check commands on device', () => {
    expect(parseCheckCommand('Lunko, check SKR')).toEqual({ mint: null, query: 'SKR' })
    expect(parseCheckCommand('lunko check $NVDAx')).toEqual({ mint: null, query: 'NVDAx' })
    expect(parseCheckCommand('Lunko, перевір SOL')).toEqual({ mint: null, query: 'SOL' })
    expect(parseCheckCommand('Лунко, перевір SKR')).toEqual({ mint: null, query: 'SKR' })
    expect(parseCheckCommand('@lunko NVDAx')).toEqual({ mint: null, query: 'NVDAx' })
    expect(parseCheckCommand('Lunko: prüfe SOL')).toEqual({ mint: null, query: 'SOL' })
    expect(parseCheckCommand('Lunko, revisa NVDAx')).toEqual({ mint: null, query: 'NVDAx' })
    expect(parseCheckCommand('Lunko, sprawdź SKR')).toEqual({ mint: null, query: 'SKR' })
  })

  it('extracts a Solana mint address from raw text or a pasted token URL', () => {
    expect(parseCheckCommand(`Lunko, check ${SKR_MINT}`)).toEqual({
      mint: SKR_MINT,
      query: SKR_MINT,
    })
    expect(parseCheckCommand(`@lunko https://jup.ag/tokens/${NVDAX_MINT}`)).toEqual({
      mint: NVDAX_MINT,
      query: NVDAX_MINT,
    })
  })

  it('returns an empty query when the person has typed only the command prefix', () => {
    expect(parseCheckCommand('@lunko')).toEqual({ mint: null, query: '' })
    expect(parseCheckCommand('@lunko ')).toEqual({ mint: null, query: '' })
    expect(parseCheckCommand('Lunko, check')).toEqual({ mint: null, query: '' })
    expect(parseCheckCommand('Lunko, перевір ')).toEqual({ mint: null, query: '' })
  })

  it('ignores normal conversation so private chat text never triggers a market lookup', () => {
    expect(parseCheckCommand('')).toBeNull()
    expect(parseCheckCommand('Hello Olena!')).toBeNull()
    expect(parseCheckCommand('Lunko looks great today')).toBeNull()
    expect(parseCheckCommand('Did you check dinner?')).toBeNull()
    expect(parseCheckCommand('I will send SOL in a minute')).toBeNull()
    expect(parseCheckCommand('@olena check this out')).toBeNull()
  })

  it('resolves Seeker (SKR), tokenized NVIDIA (NVDAx) and Solana (SOL) presets without meme defaults', () => {
    expect(CHECK_EXAMPLES).toEqual(['SKR', 'NVDAx', 'SOL'])
    expect(presetMatches('skr')[0]?.mint).toBe(SKR_MINT)
    expect(presetMatches('nvdax')[0]?.mint).toBe(NVDAX_MINT)
    expect(presetMatches('sol')[0]?.mint).toBe(SOL_MINT)
  })
})
