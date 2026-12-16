import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import type { MessagingSession } from '@/adapters/messaging/xmtp'

const mockHasKey = jest.fn(async () => true)
jest.mock('@/features/account/data-access/recovery-store', () => ({ hasRecoveryKey: () => mockHasKey() }))
jest.mock('@/features/account/data-access/device-key', () => ({
  loadDeviceKey: async () => ({ publicKeyHex: '11'.repeat(32), sign: async () => '' }),
}))
jest.mock('@/features/feedback/data-access/device-facts', () => ({
  readDeviceFacts: () => ({ model: 'Solana Seeker' }),
}))
jest.mock('@/features/wallet/util/format-error', () => ({ formatError: (error: unknown) => String(error) }))

// eslint-disable-next-line @typescript-eslint/no-require-imports
const note = require('./device-note') as typeof import('./device-note')

function session() {
  const announceDevice = jest.fn(async (_note: { subject: string; name: string }) => undefined)
  return { announceDevice, session: { announceDevice } as unknown as MessagingSession }
}

describe('this phone’s note to its other devices', () => {
  beforeEach(() => {
    mockHasKey.mockResolvedValue(true)
  })

  it('names the phone by its model and its key the way Edge does', async () => {
    const { announceDevice, session: s } = session()
    await note.announceThisDevice(s)
    expect(announceDevice).toHaveBeenCalledWith({ name: 'Solana Seeker', subject: expect.stringMatching(/^k1_/) })
  })

  it('sends nothing for an account without a recovery key', async () => {
    mockHasKey.mockResolvedValue(false)
    const { announceDevice, session: s } = session()
    await note.announceThisDevice(s)
    expect(announceDevice).not.toHaveBeenCalled()
  })

  it('stays quiet for W after this phone revoked a device', async () => {
    const now = Date.now()
    const clock = jest.spyOn(Date, 'now').mockReturnValue(now)
    note.holdDeviceNotes()
    const { announceDevice, session: s } = session()
    await note.announceThisDevice(s)
    expect(announceDevice).not.toHaveBeenCalled()
    clock.mockReturnValue(now + note.REVOKE_WINDOW_MS + 1)
    await note.announceThisDevice(s)
    expect(announceDevice).toHaveBeenCalledTimes(1)
    clock.mockRestore()
  })
})
