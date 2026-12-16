import { afterAll, beforeAll, beforeEach, describe, expect, it, jest } from '@jest/globals'
import { webcrypto } from 'node:crypto'

import { adoptDeviceKey, type DeviceKey, deviceKeyFromSeed, forgetDeviceKey } from './device-key'
import { identity, nodeFetch, startEdge } from './edge-contract-helpers'
import { bindInbox, claimHandle, deleteAccountOnEdge, EdgeError } from './edge-account'
import {
  answerOffer,
  DevicesUnsupportedError,
  leaveOnEdge,
  listDevicesOnEdge,
  offerDevice,
  readOffer,
  readOfferAnswer,
  replaceRecoveryOnEdge,
  restoreOnEdge,
  revokeDevicesOnEdge,
  setRecoveryOnEdge,
} from './edge-devices'
import { toHex } from '@/features/account/util/ed25519'
import { newRecoveryKey } from '@/features/account/util/recovery-key-code'
import { deriveRecoveryKeys } from '@/features/account/util/recovery-keys'

// The phone's calls for devices and the recovery key against the real Lunko Edge of server/edge, run as
// its own Node process on memory stores (edge-devices.edge-server.mjs): every text, field and answer the
// phone relies on is the server's own, not a copy of it.

const mockSecure = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'when-unlocked-this-device-only',
  deleteItemAsync: async (key: string) => void mockSecure.delete(key),
  getItemAsync: async (key: string) => mockSecure.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockSecure.set(key, value),
}))
jest.mock('@/core/config', () => ({
  get EDGE_URL() {
    return (globalThis as { edgeUrl?: string }).edgeUrl
  },
}))

if (!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto })

jest.setTimeout(30_000)

let edge: { url: string; stop: () => void }
beforeAll(async () => {
  edge = await startEdge('on')
})
afterAll(() => edge.stop())
beforeEach(async () => {
  globalThis.fetch = nodeFetch as unknown as typeof fetch
  ;(globalThis as { edgeUrl?: string }).edgeUrl = edge.url
  await forgetDeviceKey()
  mockSecure.clear()
})

let counter = 0
const uniqueHandle = () => `olena_${(Date.now() % 100000) + (counter += 1)}`.slice(0, 15)

async function device(): Promise<DeviceKey & { seed: Uint8Array }> {
  const seed = webcrypto.getRandomValues(new Uint8Array(32))
  return Object.assign(await deviceKeyFromSeed(seed), { seed })
}

async function person() {
  const handle = uniqueHandle()
  const phone = await device()
  const claimed = await claimHandle(handle, undefined, phone)
  expect(claimed.status).toBe('claimed')
  return { handle, phone }
}

async function codeOf(error: Promise<unknown>): Promise<string> {
  try {
    await error
  } catch (caught) {
    if (caught instanceof EdgeError) return `${caught.status} ${caught.code}`
    throw caught
  }
  throw new Error('no refusal')
}

describe('the phone and Lunko Edge: devices and the recovery key', () => {
  it('sets the recovery key of a new account, binds its inbox with it, and lists one device', async () => {
    const { handle, phone } = await person()
    const recovery = deriveRecoveryKeys(newRecoveryKey())
    expect(await setRecoveryOnEdge(recovery.edge, { device: phone })).toEqual({ moved: false })
    expect(await setRecoveryOnEdge(recovery.edge, { device: phone })).toEqual({ moved: false })
    const inbox = identity()
    expect(await codeOf(bindInbox(handle, inbox.inboxId, inbox.sign, undefined, phone))).toBe('403 recovery_key_needed')
    const wrong = deriveRecoveryKeys(newRecoveryKey()).edge
    expect(await codeOf(bindInbox(handle, inbox.inboxId, inbox.sign, wrong, phone))).toBe('403 not_your_recovery_key')
    expect((await bindInbox(handle, inbox.inboxId, inbox.sign, recovery.edge, phone)).status).toBe('bound')
    const listed = await listDevicesOnEdge(phone)
    expect(listed.recovery).toBe(true)
    expect(listed.devices.map(({ self, via, revokedAt }) => ({ revokedAt, self, via }))).toEqual([
      { revokedAt: null, self: true, via: 'first' },
    ])
  })

  it('moves an account of an old code: the old key is revoked at once and the next key acts', async () => {
    const { phone } = await person()
    const next = await device()
    const recovery = deriveRecoveryKeys(newRecoveryKey())
    expect(await setRecoveryOnEdge(recovery.edge, { device: phone, next })).toEqual({ moved: true })
    expect(await setRecoveryOnEdge(recovery.edge, { device: phone, next })).toEqual({ moved: true })
    expect(await codeOf(listDevicesOnEdge(phone))).toBe('401 device_revoked')
    const listed = await listDevicesOnEdge(next)
    expect(listed.devices.map(({ self, via, revokedAt }) => ({ revoked: revokedAt !== null, self, via }))).toEqual([
      { revoked: true, self: false, via: 'first' },
      { revoked: false, self: true, via: 'move' },
    ])
  })

  it('brings a new phone in by the recovery key, the new phone revokes the old one, and a phone can leave', async () => {
    const { handle, phone } = await person()
    const recovery = deriveRecoveryKeys(newRecoveryKey())
    await setRecoveryOnEdge(recovery.edge, { device: phone })
    const inbox = identity()
    await bindInbox(handle, inbox.inboxId, inbox.sign, recovery.edge, phone)
    const newPhone = await device()
    const restored = await restoreOnEdge(recovery.edge, newPhone)
    expect(restored).toEqual({ handle, inboxId: inbox.inboxId, status: 'restored' })
    expect(await restoreOnEdge(recovery.edge, newPhone)).toEqual(restored)
    const others = (await listDevicesOnEdge(newPhone)).devices.filter((item) => !item.self)
    expect(others.map((item) => item.via)).toEqual(['first'])
    const revoked = await revokeDevicesOnEdge(
      others.map((item) => item.subject),
      recovery.edge,
      newPhone,
    )
    expect(revoked).toEqual(others.map((item) => item.subject))
    expect(await codeOf(listDevicesOnEdge(phone))).toBe('401 device_revoked')
    const third = await device()
    await restoreOnEdge(recovery.edge, third)
    await leaveOnEdge(third)
    expect(await codeOf(listDevicesOnEdge(third))).toBe('401 device_revoked')
    expect(await restoreOnEdge(deriveRecoveryKeys(newRecoveryKey()).edge, await device())).toEqual({
      status: 'no_account',
    })
  })

  it('links a device by QR: the old device offers, the new one reads and answers, the old one reads it', async () => {
    const { handle, phone } = await person()
    const recovery = deriveRecoveryKeys(newRecoveryKey())
    await setRecoveryOnEdge(recovery.edge, { device: phone })
    const inbox = identity()
    await bindInbox(handle, inbox.inboxId, inbox.sign, recovery.edge, phone)
    const desktop = await device()
    const desktopIdentity = identity()
    const text = `Authenticate to inbox ${inbox.inboxId}\nLink address to inbox ${desktopIdentity.address}`
    const mac = toHex(webcrypto.getRandomValues(new Uint8Array(32)))
    expect(await readOffer(desktop)).toBeNull()
    await offerDevice(desktop.publicKeyHex, text, mac, phone)
    expect(await readOffer(desktop)).toEqual({ mac, text })
    expect(await readOfferAnswer(desktop.publicKeyHex, phone)).toBeNull()
    const signature = toHex(await desktopIdentity.sign(text))
    expect(await answerOffer(desktop, signature)).toEqual({ handle, inboxId: inbox.inboxId })
    expect(await readOfferAnswer(desktop.publicKeyHex, phone)).toBe(signature)
    const vias = (await listDevicesOnEdge(phone)).devices.map((item) => item.via)
    expect(vias).toEqual(['first', 'qr'])
  })

  it('replaces the recovery key: the old one opens nothing, the new one opens the account', async () => {
    const { phone } = await person()
    const first = deriveRecoveryKeys(newRecoveryKey())
    const second = deriveRecoveryKeys(newRecoveryKey())
    await setRecoveryOnEdge(first.edge, { device: phone })
    await replaceRecoveryOnEdge(first.edge, second.edge, phone)
    await replaceRecoveryOnEdge(first.edge, second.edge, phone)
    expect(await restoreOnEdge(first.edge, await device())).toEqual({ status: 'no_account' })
    expect((await restoreOnEdge(second.edge, await device())).status).toBe('restored')
  })

  it('asks for the @name only after Edge answered handle_needed, then starts the account again', async () => {
    const { handle, phone } = await person()
    const recovery = deriveRecoveryKeys(newRecoveryKey())
    await setRecoveryOnEdge(recovery.edge, { device: phone })
    await adoptDeviceKey(phone.seed, handle)
    await deleteAccountOnEdge(handle)
    const newPhone = await device()
    expect(await restoreOnEdge(recovery.edge, newPhone)).toEqual({ status: 'handle_needed' })
    expect(await restoreOnEdge(recovery.edge, newPhone, 'someone_else')).toEqual({ status: 'not_held' })
    expect(await restoreOnEdge(recovery.edge, newPhone, handle)).toEqual({ handle, inboxId: null, status: 'restored' })
  })

  it('answers that devices are off on an Edge without them, so the phone keeps to what it did', async () => {
    const off = await startEdge('off')
    try {
      ;(globalThis as { edgeUrl?: string }).edgeUrl = off.url
      const { phone } = await person()
      const recovery = deriveRecoveryKeys(newRecoveryKey())
      await expect(setRecoveryOnEdge(recovery.edge, { device: phone })).rejects.toBeInstanceOf(DevicesUnsupportedError)
      await expect(listDevicesOnEdge(phone)).rejects.toBeInstanceOf(DevicesUnsupportedError)
      await expect(restoreOnEdge(recovery.edge, await device())).rejects.toBeInstanceOf(DevicesUnsupportedError)
    } finally {
      off.stop()
    }
  })
})
