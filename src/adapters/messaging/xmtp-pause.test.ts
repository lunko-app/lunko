import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { connectMessaging } from './xmtp'

/** One live reader of the fake client: it runs until it is ended. */
interface FakeStream {
  end: jest.Mock<() => Promise<void>>
}

const mockStreams: FakeStream[] = []

function mockStream() {
  let finish = () => {}
  const running = new Promise<void>((resolve) => {
    finish = resolve
  })
  const stream = {
    end: jest.fn(async () => {
      // The SDK's reader ends a moment after it is asked to.
      await Promise.resolve()
      finish()
    }),
    onValue: () => running,
  }
  mockStreams.push(stream)
  return stream
}

jest.mock('@xmtp/react-native-sdk', () => ({
  Client: {
    create: async () => ({
      conversations: { streamAllMessages: () => mockStream() },
      inboxId: 'inbox-me',
    }),
  },
  generateInboxId: () => 'inbox-me',
  LocalSigningKey: { fromHex: () => ({}) },
}))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) =>
    key === 'messaging.opened-inbox' ? null : key === 'messaging.database-key' ? 'ab'.repeat(32) : 'cd'.repeat(32),
  setItemAsync: async () => undefined,
}))
jest.mock('expo-file-system', () => ({ Directory: class {}, Paths: { document: {} } }))

async function settled() {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

async function openSession(onError = jest.fn()) {
  const session = await connectMessaging({
    getToken: async () => ({ expiresAt: '2030-01-01T00:00:00Z', token: 't' }),
    onError,
    onText: () => undefined,
    serverUrl: 'https://xmtp.test',
  })
  return { onError, session }
}

describe('the live reader while the app is in the background', () => {
  beforeEach(() => {
    mockStreams.length = 0
  })

  it('stops in the background and opens again, once, when the app comes back', async () => {
    const { onError, session } = await openSession()
    expect(mockStreams).toHaveLength(1)

    session.pause?.()
    expect(mockStreams[0]?.end).toHaveBeenCalledTimes(1)
    session.resume?.()
    await settled()

    expect(mockStreams).toHaveLength(2)
    expect(onError).not.toHaveBeenCalled()
  })

  it('opens one reader after quick turns between the background and the front', async () => {
    const { session } = await openSession()

    session.pause?.()
    session.resume?.()
    session.pause?.()
    session.resume?.()
    await settled()

    expect(mockStreams).toHaveLength(2)
  })

  it('opens no reader while the app stays in the background', async () => {
    const { session } = await openSession()

    session.pause?.()
    session.pause?.()
    await settled()

    expect(mockStreams).toHaveLength(1)
  })
})
