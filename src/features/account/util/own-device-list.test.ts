import { describe, expect, it } from '@jest/globals'

import type { OwnDeviceNote } from '@/adapters/messaging/port'
import { deviceLabel, type DeviceSources, ownDeviceList } from '@/features/account/util/own-device-list'

const W = 15_000
const NOW = Date.parse('2026-12-16T12:00:00Z')
const SELF = 'a'.repeat(64)
const OLD = 'b'.repeat(64)
const LOOSE = 'c'.repeat(64)
const subject = (char: string) => `k1_${char.repeat(32)}`

function note(installation: string, char: string, at: number, seen: string[] = []): OwnDeviceNote {
  return { address: `0x${char.repeat(40)}`, at, installation, name: `Phone ${char}`, seen, subject: subject(char) }
}

function sources(over: Partial<DeviceSources>): DeviceSources {
  return {
    edge: [{ addedAt: '2026-12-01T10:00:00Z', revokedAt: null, self: true, subject: subject('a') }],
    inbox: {
      installations: [{ createdAt: null, id: SELF, own: true }],
      recoveryAddress: '0x',
      recoveryIsThisPhone: false,
    },
    notes: [],
    now: NOW,
    recovery: true,
    revokedHere: new Map(),
    selfName: 'Seeker',
    selfSubject: subject('a'),
    window: W,
    ...over,
  }
}

const twoPhones = (edgeRevokedAt: string | null, oldInInbox: boolean) =>
  sources({
    edge: [
      { addedAt: '2026-12-01T10:00:00Z', revokedAt: null, self: true, subject: subject('a') },
      { addedAt: '2026-11-01T10:00:00Z', revokedAt: edgeRevokedAt, self: false, subject: subject('b') },
    ],
    inbox: {
      installations: [
        { createdAt: null, id: SELF, own: true },
        ...(oldInInbox ? [{ createdAt: null, id: OLD, own: false }] : []),
      ],
      recoveryAddress: '0x',
      recoveryIsThisPhone: false,
    },
    notes: [note(SELF, 'a', NOW - 60_000), note(OLD, 'b', NOW - 120_000, [SELF])],
  })

describe('the list of own devices', () => {
  it('shows this phone first, named by its model, and alone it is active once its note is older than W', () => {
    const [self] = ownDeviceList(sources({ notes: [note(SELF, 'a', NOW - W - 1)] }))
    expect(self).toMatchObject({ closable: false, name: 'Seeker', self: true, state: 'active' })
    expect(ownDeviceList(sources({ notes: [note(SELF, 'a', NOW - 1000)] }))[0]?.state).toBe('connecting')
  })

  it('is one active phone for an account without a recovery key', () => {
    const list = ownDeviceList(sources({ recovery: false }))
    expect(list).toHaveLength(1)
    expect(list[0]?.state).toBe('active')
  })

  it('reads another device as active, and this phone as confirmed by its note', () => {
    const [self, old] = ownDeviceList(twoPhones(null, true))
    expect(self?.state).toBe('active')
    expect(old).toMatchObject({ closable: true, name: 'Phone b', state: 'active' })
    expect(old?.target).toEqual({ address: `0x${'b'.repeat(40)}`, installation: OLD, subject: subject('b') })
  })

  it('keeps this phone connecting until another device has read its note', () => {
    const source = twoPhones(null, true)
    const unread = { ...source, notes: [note(SELF, 'a', NOW - 60_000), note(OLD, 'b', NOW - 120_000, [])] }
    expect(ownDeviceList(unread)[0]?.state).toBe('connecting')
  })

  it('tells a wiped device (key closed, installation left) from a revoked one', () => {
    expect(ownDeviceList(twoPhones('2026-12-16T11:00:00Z', true))[1]).toMatchObject({ closable: true, state: 'wiped' })
    expect(ownDeviceList(twoPhones('2026-12-16T11:00:00Z', false))[1]).toMatchObject({
      closable: false,
      state: 'revoked',
    })
  })

  it('shows revoking for W after the recovery key closed it, and while its key on Edge is still open', () => {
    const justNow = { ...twoPhones('2026-12-16T11:59:58Z', false) }
    expect(ownDeviceList(justNow)[1]?.state).toBe('revoking')
    const keyOpen = twoPhones(null, false)
    expect(ownDeviceList(keyOpen)[1]).toMatchObject({ closable: true, state: 'revoking' })
  })

  it('lists an installation with no note as connecting and pairs it with an open key no note names', () => {
    const source = sources({
      edge: [
        { addedAt: '2026-12-01T10:00:00Z', revokedAt: null, self: true, subject: subject('a') },
        { addedAt: '2026-12-16T11:59:00Z', revokedAt: null, self: false, subject: subject('c') },
      ],
      inbox: {
        installations: [
          { createdAt: null, id: SELF, own: true },
          { createdAt: NOW - 50_000, id: LOOSE, own: false },
        ],
        recoveryAddress: '0x',
        recoveryIsThisPhone: false,
      },
      notes: [note(SELF, 'a', NOW - 60_000)],
    })
    const [, loose] = ownDeviceList(source)
    expect(loose).toMatchObject({ closable: true, name: '', state: 'connecting' })
    expect(loose?.target).toEqual({ address: null, installation: LOOSE, subject: subject('c') })
  })

  it('never lists the old key this phone replaced, nor a note of this phone under its old key', () => {
    const source = sources({
      edge: [
        { addedAt: '2026-11-01T10:00:00Z', revokedAt: '2026-12-01T10:00:00Z', self: false, subject: subject('z') },
        { addedAt: '2026-12-01T10:00:00Z', revokedAt: null, self: true, subject: subject('a') },
      ],
      notes: [note(SELF, 'a', NOW - 60_000)],
    })
    expect(ownDeviceList(source)).toHaveLength(1)
  })
})

it('hides technical device names and preserves recognisable models', () => {
  expect(deviceLabel('Google sdk_gphone64_x86_64')).toBe('')
  expect(deviceLabel('Android SDK built for arm64')).toBe('')
  expect(deviceLabel('Solana Seeker')).toBe('Solana Seeker')
  expect(deviceLabel('Google Pixel 9')).toBe('Google Pixel 9')
})
