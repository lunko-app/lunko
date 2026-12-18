import { describe, expect, it, jest } from '@jest/globals'

import type { MessagingSession } from '@/adapters/messaging/xmtp'

type Shared = typeof import('./shared-messaging')
type Adapter = { connectMessaging: jest.Mock; forgetMessagingOnDevice: jest.Mock }

jest.mock('@/core/config', () => ({ XMTP_URL: 'https://xmtp.test' }))
let mockRevoked = false
const mockListeners: (() => void)[] = []
jest.mock('@/features/account/data-access/revoked-here', () => ({
  $revokedHere: { get: () => mockRevoked },
  isRevokedHere: async () => mockRevoked,
  onRevokedHere: (listener: () => void) => void mockListeners.push(listener),
}))
jest.mock('@/features/messaging/data-access/inbox-binding', () => ({ linkInboxToName: async () => undefined }))
jest.mock('@/features/messaging/data-access/messaging-token', () => ({ fetchMessagingToken: async () => 'token' }))
jest.mock('@/features/messaging/data-access/new-device-hello', () => ({
  newDeviceHello: (peer: string) => `hello for ${peer}`,
}))
jest.mock('@/features/messaging/data-access/chat-memory', () => ({
  chatMemoryOf: (inboxId: string) => ({ devices: `devices of ${inboxId}`, held: `held of ${inboxId}` }),
}))

/** A fresh shared session module over an adapter whose session opens (or not) as given. */
function sharedWith(session: Partial<MessagingSession> | null): { shared: Shared; adapter: Adapter } {
  const adapter: Adapter = {
    connectMessaging: jest.fn(async () => {
      if (!session) throw new Error('no network')
      return session
    }),
    forgetMessagingOnDevice: jest.fn(async () => undefined),
  }
  // A fresh registry with the adapter in it: the session module reads the adapter only when it opens a
  // session, so the stand-in must still be there then, not only while the module loads.
  jest.resetModules()
  jest.doMock('@/adapters/messaging/xmtp', () => adapter)
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const shared = require('./shared-messaging') as Shared
  return { adapter, shared }
}

describe('erasing the shared messaging session at account deletion', () => {
  it('wipes the keys and the database folder of a phone whose session does not open', async () => {
    const { adapter, shared } = sharedWith(null)
    await expect(shared.eraseSharedMessaging()).resolves.toEqual([])
    expect(adapter.forgetMessagingOnDevice).toHaveBeenCalledTimes(1)
  })

  it('erases an open session and names the people of its chats', async () => {
    const erase = jest.fn(async () => undefined)
    const { adapter, shared } = sharedWith({ allPeers: async () => ['peer-a', 'peer-b'], erase })
    await expect(shared.eraseSharedMessaging()).resolves.toEqual(['peer-a', 'peer-b'])
    expect(erase).toHaveBeenCalledTimes(1)
    expect(adapter.forgetMessagingOnDevice).not.toHaveBeenCalled()
  })

  it('names the people of the chats even when the erase fails', async () => {
    const erase = jest.fn(async () => {
      throw new Error('disk busy')
    })
    const { shared } = sharedWith({ allPeers: async () => ['peer-a'], erase })
    const peers: string[] = []
    await expect(shared.eraseSharedMessaging(peers)).rejects.toThrow('disk busy')
    expect(peers).toEqual(['peer-a'])
  })

  it('opens no session while the phone is being wiped, and opens one again afterwards', async () => {
    const { adapter, shared } = sharedWith(null)
    await shared.eraseSharedMessaging()
    const tries = adapter.connectMessaging.mock.calls.length
    await expect(shared.openSharedMessaging()).rejects.toThrow('the account is being deleted')
    expect(adapter.connectMessaging).toHaveBeenCalledTimes(tries)
    shared.endMessagingErase()
    await expect(shared.openSharedMessaging()).rejects.toThrow('no network')
    expect(adapter.connectMessaging).toHaveBeenCalledTimes(tries + 1)
  })
})

describe('opening the shared messaging session', () => {
  it("hands the adapter the hello a person's new device gets before a kept text", async () => {
    const { adapter, shared } = sharedWith({ inboxId: 'inbox-me' })
    await shared.openSharedMessaging()
    const options = adapter.connectMessaging.mock.calls[0]?.[0] as { newDeviceHello?: (peer: string) => string | null }
    expect(options.newDeviceHello?.('inbox-marta')).toBe('hello for inbox-marta')
  })

  it('hands the adapter what the phone keeps for that check, for the account that opens', async () => {
    const { adapter, shared } = sharedWith({ inboxId: 'inbox-me' })
    await shared.openSharedMessaging()
    const options = adapter.connectMessaging.mock.calls[0]?.[0] as { memoryOf?: (inboxId: string) => unknown }
    expect(options.memoryOf?.('inbox-me')).toEqual({ devices: 'devices of inbox-me', held: 'held of inbox-me' })
  })
})

describe('a phone revoked with the recovery key', () => {
  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await Promise.resolve()
  }
  function revocable() {
    const calls: string[] = []
    mockRevoked = false
    mockListeners.length = 0
    const { shared } = sharedWith({
      disableWake: async () => void calls.push('no alerts'),
      inboxId: 'inbox-me',
      pause: () => void calls.push('pause'),
      resume: () => void calls.push('resume'),
    })
    return { calls, shared }
  }

  it('stops reading for good and takes its alert registration back', async () => {
    const { calls, shared } = revocable()
    await shared.openSharedMessaging()
    await settle()
    expect(calls).toEqual([])
    mockRevoked = true
    for (const listener of mockListeners) listener()
    await settle()
    expect(calls).toEqual(['pause', 'no alerts'])
    // Coming to the front never starts the reader again.
    shared.setMessagingInFront(true)
    await settle()
    expect(calls).toEqual(['pause', 'no alerts'])
    mockRevoked = false
  })

  it('stops at the next start too, when the mark is already there', async () => {
    const { calls, shared } = revocable()
    mockRevoked = true
    await shared.openSharedMessaging()
    await settle()
    expect(calls).toEqual(['pause', 'no alerts'])
    mockRevoked = false
  })
})
