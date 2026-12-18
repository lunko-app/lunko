import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { fetchMessagingToken } from './messaging-token'

let mockMarked = false
let mockAsked = 0
let mockAnswer: { code: string } | null = null

jest.mock('@/features/account/data-access/edge-account', () => ({
  EdgeError: class EdgeError extends Error {
    code: string
    constructor(...args: [number, string]) {
      super(args[1])
      this.code = args[1]
    }
  },
  requestMessagingToken: async () => {
    mockAsked += 1
    if (mockAnswer) throw mockAnswer
    return { expiresAt: '2030-01-01T00:00:00Z', token: 't' }
  },
}))
jest.mock('@/features/account/data-access/revoked-here', () => ({
  isRevokedHere: async () => mockMarked,
  isRevokedKey: (error: { code?: string }) => error.code === 'device_revoked',
  noteRevokedHere: async () => {
    mockMarked = true
  },
}))

beforeEach(() => {
  mockMarked = false
  mockAsked = 0
  mockAnswer = null
})

// The pass of a revoked phone lives up to ten minutes and the messaging server does not end an open reader with it:
// the phone stops reading because this refusal is noted (revoked-here.ts).
describe('a pass to the messaging server', () => {
  it('is refused to a revoked phone, the refusal is noted, and Edge is not asked again', async () => {
    mockAnswer = { code: 'device_revoked' }
    await expect(fetchMessagingToken()).rejects.toMatchObject({ code: 'device_revoked' })
    expect(mockMarked).toBe(true)
    await expect(fetchMessagingToken()).rejects.toMatchObject({ code: 'device_revoked' })
    expect(mockAsked).toBe(1)
  })

  it('another failure marks nothing', async () => {
    mockAnswer = { code: 'offline' }
    await expect(fetchMessagingToken()).rejects.toMatchObject({ code: 'offline' })
    expect(mockMarked).toBe(false)
    mockAnswer = null
    await expect(fetchMessagingToken()).resolves.toMatchObject({ token: 't' })
  })
})
