import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import type { ChatSummary, MessagingText } from '@/adapters/messaging/xmtp'
import { nameLink } from '@/features/chats/util/display-name'

// My name goes to the chats I accepted, once per change; theirs is read from each chat (T-216).

const mockStore = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: async (key: string) => void mockStore.delete(key),
  getItemAsync: async (key: string) => mockStore.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockStore.set(key, value),
}))

const OLENA = 'a'.repeat(64)
const STRANGER = 'b'.repeat(64)
const MIA = 'c'.repeat(64)
const TARAS = 'd'.repeat(64)
const isBot = (inboxId: string) => inboxId === MIA

const chat = (peerInboxId: string, consent: ChatSummary['consent']): ChatSummary => ({
  consent,
  createdAt: new Date(0),
  last: null,
  peerInboxId,
})
const CHATS = [chat(OLENA, 'allowed'), chat(STRANGER, 'unknown'), chat(MIA, 'allowed'), chat(TARAS, 'allowed')]

const text = (fromMe: boolean, body: string, at: number): MessagingText => ({
  conversationId: 'c',
  fromMe,
  id: `${at}`,
  peerInboxId: OLENA,
  senderInboxId: fromMe ? 'me' : OLENA,
  sentAt: new Date(at),
  text: body,
})

type ChatNames = typeof import('@/features/chats/data-access/chat-names')

/** The module as a new start of the app finds it: nothing in memory, the secure store as it was. */
function freshModule(): ChatNames {
  let loaded: ChatNames | undefined
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    loaded = require('@/features/chats/data-access/chat-names') as ChatNames
  })
  return loaded!
}

function phone() {
  const sent: { to: string; text: string }[] = []
  let failing = false
  return {
    fail: (value: boolean) => void (failing = value),
    sendText: async (to: string, body: string) => {
      if (failing) throw new Error('offline')
      sent.push({ text: body, to })
      return `${sent.length}`
    },
    sent,
  }
}

describe('my name in my chats', () => {
  beforeEach(() => mockStore.clear())

  it('goes once to each chat I accepted, never to a request or a bot', async () => {
    const names = freshModule()
    const session = phone()
    await names.shareMyName(session, CHATS, 'Olia', isBot)
    expect(session.sent).toEqual([
      { text: nameLink('Olia'), to: OLENA },
      { text: nameLink('Olia'), to: TARAS },
    ])
    // A new start of the app sends nothing again.
    await freshModule().shareMyName(session, CHATS, 'Olia', isBot)
    expect(session.sent).toHaveLength(2)
  })

  it('goes again after the name changes, and is taken back when it goes', async () => {
    const names = freshModule()
    const session = phone()
    await names.shareMyName(session, [chat(OLENA, 'allowed')], 'Olia', isBot)
    await names.shareMyName(session, [chat(OLENA, 'allowed')], 'Olia K.', isBot)
    await names.shareMyName(session, [chat(OLENA, 'allowed')], undefined, isBot)
    expect(session.sent.map((sent) => sent.text)).toEqual([nameLink('Olia'), nameLink('Olia K.'), nameLink('')])
  })

  it('sends nothing while I have no name besides the @name', async () => {
    const session = phone()
    await freshModule().shareMyName(session, CHATS, undefined, isBot)
    expect(session.sent).toEqual([])
  })

  it('tries again on the next round after a send failed', async () => {
    const names = freshModule()
    const session = phone()
    session.fail(true)
    await names.shareMyName(session, CHATS, 'Olia', isBot)
    expect(session.sent).toEqual([])
    session.fail(false)
    await names.shareMyName(session, CHATS, 'Olia', isBot)
    expect(session.sent.map((sent) => sent.to)).toEqual([OLENA, TARAS])
  })

  it('never sends twice when two rounds start together', async () => {
    const names = freshModule()
    const session = phone()
    await Promise.all([
      names.shareMyName(session, CHATS, 'Olia', isBot),
      names.shareMyName(session, CHATS, 'Olia', isBot),
    ])
    expect(session.sent).toHaveLength(2)
  })
})

describe('their name from the chat', () => {
  it('is the newest one the other person sent, never mine', () => {
    const names = freshModule()
    const texts = [
      text(false, nameLink('Olena K.'), 30),
      text(false, nameLink('Olena'), 10),
      text(true, nameLink('Me'), 40),
      text(false, 'lunko://name?n=Olena&x=1', 50),
      text(false, 'Hi', 60),
    ]
    expect(names.newestName(texts)).toEqual({ at: 30, name: 'Olena K.' })
    expect(names.newestName([text(false, 'Hi', 1)])).toBeNull()
  })

  it('is read once a run from each chat I accepted, never a request or a bot', async () => {
    const names = freshModule()
    const asked: string[] = []
    const session = {
      history: async (inboxId: string) => {
        asked.push(inboxId)
        return [text(false, nameLink('Olena'), 5)]
      },
    }
    const noted: [string, string, number][] = []
    const note = async (inboxId: string, name: string, at: number) => void noted.push([inboxId, name, at])
    const read = new Set<string>()
    await names.learnNames(session, CHATS, isBot, read, note)
    await names.learnNames(session, CHATS, isBot, read, note)
    expect(asked).toEqual([OLENA, TARAS])
    expect(noted).toEqual([
      [OLENA, 'Olena', 5],
      [TARAS, 'Olena', 5],
    ])
  })
})
