import { describe, expect, it } from '@jest/globals'

import { withClaim, withCheck } from '@/features/chats/util/contacts'
import {
  cleanName,
  MIA_NAME,
  nameLink,
  nameToShare,
  peerView,
  readName,
  selfView,
  shownName,
  visibleTexts,
  withName,
} from '@/features/chats/util/display-name'
import { helloLink } from '@/features/chats/util/invite'
import { messageLabel } from '@/features/chats/util/message-label'

const INBOX = 'a'.repeat(64)
const MIA = 'b'.repeat(64)
const BOTS = new Set([MIA])
const NEW = 'New contact'

describe('a name travels only as a hidden message in the chat', () => {
  it('reads back the name it sent', () => {
    expect(readName(nameLink('Olena Kovalenko'))).toBe('Olena Kovalenko')
    expect(readName(nameLink('Олена 🌻'))).toBe('Олена 🌻')
  })

  it('takes no other text for a name message', () => {
    expect(readName('Hi! lunko://name?n=Olena')).toBeNull()
    expect(readName('lunko://name?n=Olena&x=1')).toBeNull()
    expect(readName(helloLink({ code: '0123456789abcdef', handle: 'olena' }))).toBeNull()
    expect(readName('lunko://name?n=%E0%A4%A')).toBeNull()
  })

  it('is never shown in the chat, a preview, a label or a report', () => {
    const texts = [{ text: 'Hi' }, { text: nameLink('Olena') }, { text: 'How are you?' }]
    expect(visibleTexts(texts).map((text) => text.text)).toEqual(['Hi', 'How are you?'])
    expect(messageLabel(nameLink('Olena'), LABELS)).toBe('')
  })

  it('drops direction and control marks and keeps a name short', () => {
    expect(cleanName('Ole‮na‬')).toBe('Olena')
    expect(cleanName('  Olena \n\t Kovalenko  ')).toBe('Olena Kovalenko')
    expect(cleanName('👩‍💻 Olena')).toBe('👩‍💻 Olena')
    expect(Array.from(cleanName('я'.repeat(60)))).toHaveLength(40)
  })
})

describe('a chat shows the name only beside a confirmed @name', () => {
  it('shows the name, with the @name as the quiet second line', () => {
    const contact = withName({ handle: 'olena', inboxId: INBOX }, INBOX, 'Olena', 1)
    expect(peerView(INBOX, contact, NEW, BOTS)).toMatchObject({ handleLine: '@olena', title: 'Olena' })
  })

  it('falls back to the @name when the person has no name', () => {
    expect(peerView(INBOX, { handle: 'olena', inboxId: INBOX }, NEW, BOTS)).toEqual({
      avatar: 'olena',
      bot: false,
      checked: true,
      seed: 'olena',
      title: '@olena',
    })
    const sameAsHandle = withName({ handle: 'olena', inboxId: INBOX }, INBOX, 'olena', 1)
    expect(shownName(sameAsHandle)).toBeUndefined()
  })

  it('never shows a name for an @name Edge did not confirm', () => {
    const claimed = withName(withClaim(undefined, INBOX, 'olena'), INBOX, 'Olena', 1)
    expect(peerView(INBOX, claimed, NEW, BOTS)).toMatchObject({ checked: false, title: NEW })
    const refused = withCheck(claimed, 'olena', 'not_bound', 2)
    expect(peerView(INBOX, refused, NEW, BOTS).title).toBe(NEW)
  })

  it('never lets a person wear the demo bot’s or the app’s name', () => {
    const mia = withName({ handle: 'olena', inboxId: INBOX }, INBOX, 'mia', 1)
    expect(peerView(INBOX, mia, NEW, BOTS).title).toBe('@olena')
    const app = withName({ handle: 'olena', inboxId: INBOX }, INBOX, 'LUNKO', 1)
    expect(peerView(INBOX, app, NEW, BOTS).title).toBe('@olena')
  })

  it('shows only the @name on a request from a stranger', () => {
    const contact = withName({ handle: 'olena', inboxId: INBOX }, INBOX, 'Mom', 1)
    const view = peerView(INBOX, contact, NEW, BOTS, true)
    expect(view.title).toBe('@olena')
    expect(view.handleLine).toBeUndefined()
  })

  it('keeps the newest name: a message out of order changes nothing', () => {
    const now = withName({ handle: 'olena', inboxId: INBOX }, INBOX, 'Olena K.', 20)
    expect(withName(now, INBOX, 'Olena', 10)).toBe(now)
    expect(withName(now, INBOX, 'Olia', 30).name).toBe('Olia')
  })

  it('keeps the name through a new claim for the same chat', () => {
    const named = withName(withClaim(undefined, INBOX, 'olena'), INBOX, 'Olena', 1)
    expect(withClaim(named, INBOX, 'olena_k').name).toBe('Olena')
  })
})

describe('Mia is Mia', () => {
  it('takes her name from the app, never from a contact', () => {
    const contact = withName({ handle: 'someone', inboxId: MIA }, MIA, 'Someone', 1)
    expect(peerView(MIA, contact, NEW, BOTS)).toMatchObject({ bot: true, title: MIA_NAME })
    const mia = peerView(MIA, undefined, NEW, BOTS)
    expect(mia).toMatchObject({ bot: true, title: 'Mia' })
    expect(mia.handleLine).toBeUndefined()
  })
})

describe('how friends see me', () => {
  it('is my name with the @name under it, or the @name alone', () => {
    expect(selfView({ displayName: 'Olena', handle: 'olena_k' })).toEqual({ handleLine: '@olena_k', title: 'Olena' })
    expect(selfView({ displayName: 'olena_k', handle: 'olena_k' })).toEqual({ title: '@olena_k' })
  })

  it('sends a name only when there is one besides the @name', () => {
    expect(nameToShare({ displayName: 'Olena', handle: 'olena_k' })).toBe('Olena')
    expect(nameToShare({ displayName: 'olena_k', handle: 'olena_k' })).toBeUndefined()
  })
})

const LABELS = {
  previewCard: 'Card',
  previewReceipt: 'Receipt',
  previewRequest: 'Payment request',
  previewWallet: 'Wallet',
  previewWalletAsk: 'Wallet ask',
  viaInvite: 'Chat via invite',
}
