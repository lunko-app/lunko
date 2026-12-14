import { describe, expect, it } from '@jest/globals'
import type { Address } from '@solana/kit'

import { type ChatsCopy, CHATS_COPY } from '@/features/chats/chats-copy'
import { botHello } from '@/features/chats/util/bot-hello'
import { assetLink, paidLink, walletAskLink, walletLink } from '@/features/chats/util/chat-links'
import { FOUND_CODE, helloLink } from '@/features/chats/util/invite'
import { buildReport } from '@/features/chats/util/report'
import { type PayRequest, payRequestLink } from '@/features/pay/util/pay-request'
import { translatedCopy } from '@/i18n/copy-registry'

import { messageLabel } from './message-label'

const MINT = 'DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263'
const WALLET = 'J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh'
const SIGNATURE = '3uWGwEwgrtVdP7Nfk19w4SPwY1tWk3Mq4gsN7E7A21FFKApPqdbVfs5vjyRDUADQM47VypG8MKHVfh2ZwQMNVK7n'
const REQUEST: PayRequest = {
  amount: '5',
  cluster: 'mainnet-beta',
  currency: 'USDC',
  handle: 'mia_demo',
  mint: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v' as Address,
  proof: SIGNATURE,
  recipient: WALLET as Address,
  reference: MINT as Address,
  requestId: '0f8fad5b-d9cb-469f-a165-70867728950e',
}
const EN = CHATS_COPY.en

const LINKS = [
  assetLink(MINT),
  payRequestLink(REQUEST),
  `lunko://request/solana-devnet/${WALLET}?amount=0.001&token=SOL`,
  paidLink(SIGNATURE),
  walletAskLink(),
  walletLink(WALLET),
  helloLink({ code: '00ff11ee22dd33cc', handle: 'bohdan' }),
  botHello('solana:mainnet', 'uk'),
]

describe('a message with a link, named the way the chat shows it', () => {
  it('names every kind of chat link by what it is', () => {
    expect(LINKS.map((text) => messageLabel(text, EN))).toEqual([
      EN.previewCard,
      EN.previewRequest,
      EN.previewRequest,
      EN.previewReceipt,
      EN.previewWalletAsk,
      EN.previewWallet,
      EN.viaInvite,
      '👋',
    ])
  })

  it('names a search’s hello nothing, as a name message: no invite started the chat', () => {
    expect(messageLabel(helloLink({ code: FOUND_CODE, handle: 'bohdan' }), EN)).toBe('')
  })

  it('never shows a link, an address or a signature, in any language', () => {
    const copies = [
      CHATS_COPY.en,
      CHATS_COPY.uk,
      translatedCopy<ChatsCopy>(CHATS_COPY, 'de'),
      translatedCopy<ChatsCopy>(CHATS_COPY, 'vi'),
    ]
    for (const copy of copies) {
      if (!copy) throw new Error('no catalog')
      for (const text of LINKS) {
        const label = messageLabel(text, copy) ?? ''
        expect(label).not.toMatch(/lunko:\/\/|https?:\/\//)
        expect(label).not.toContain(WALLET)
        expect(label).not.toContain(MINT)
        expect(label).not.toContain(SIGNATURE)
      }
    }
  })

  it('leaves plain text to be shown as it is', () => {
    expect(messageLabel('See you at 7', EN)).toBeNull()
    expect(messageLabel(`lunko://asset/solana/BONK`, EN)).toBeNull()
  })

  it('changes nothing in what a report sends: the message as received', () => {
    const report = JSON.parse(
      buildReport({
        conversationId: '1'.repeat(32),
        inboxId: '2'.repeat(64),
        messages: [{ fromMe: false, id: 'a'.repeat(32), sentAt: new Date(1_765_000_000_000), text: assetLink(MINT) }],
        reason: 'spam',
      }),
    )
    expect(report.messages[0].text).toBe(assetLink(MINT))
  })
})
