import type { ChatDevicesMemory, HeldText, HeldTexts } from '@/adapters/messaging/new-devices'
import type { RevokedCleanup, RevokedCleanupMemory } from '@/adapters/messaging/revoked-devices'
import { openPhoneStore, type PhoneStore } from '@/adapters/storage/phone-store'

// What the phone keeps for the new-device check of the messaging adapter (new-devices.ts), per account: the devices
// each one-to-one chat holds, a text the adapter took off the library for a moment, and the chats a revoked device
// still has to leave (revoked-devices.ts). In the encrypted store
// `lunko-chats`, which a wipe of the phone empties with the account's other data.

const STORE_ID = 'lunko-chats'
// Older lists inferred membership from the device clock. Recheck them once.
const devicesKey = (inboxId: string, chatId: string) => `devices.verified.${inboxId}.${chatId}`
const heldKey = (inboxId: string) => `held.${inboxId}`
const revokedKey = (inboxId: string) => `revoked.${inboxId}`

function readJson(storage: PhoneStore, key: string): unknown {
  const raw = storage.getString(key)
  if (raw === undefined) return undefined
  try {
    return JSON.parse(raw) as unknown
  } catch {
    return undefined
  }
}

function isHeldText(value: unknown): value is HeldText {
  if (!value || typeof value !== 'object') return false
  const text = value as Record<string, unknown>
  return (
    typeof text.id === 'string' &&
    typeof text.peerInboxId === 'string' &&
    typeof text.text === 'string' &&
    typeof text.atMs === 'number'
  )
}

const isIds = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

function isCleanup(value: unknown): value is RevokedCleanup {
  if (!value || typeof value !== 'object') return false
  const cleanup = value as Record<string, unknown>
  return typeof cleanup.at === 'number' && isIds(cleanup.devices) && (cleanup.chats === null || isIds(cleanup.chats))
}

/** The account's memory of its chats; `storage` is for tests. */
export function chatMemoryOf(
  inboxId: string,
  storage: PhoneStore = openPhoneStore(STORE_ID),
): { devices: ChatDevicesMemory; held: HeldTexts; revoked: RevokedCleanupMemory } {
  const devices: ChatDevicesMemory = {
    read(chatId) {
      const ids = readJson(storage, devicesKey(inboxId, chatId))
      return Array.isArray(ids) ? new Set(ids.filter((id): id is string => typeof id === 'string')) : null
    },
    add(chatId, added) {
      const known = new Set(devices.read(chatId))
      for (const id of added) known.add(id)
      storage.set(devicesKey(inboxId, chatId), JSON.stringify([...known]))
    },
    remove(chatId, removed) {
      const known = devices.read(chatId)
      if (!known) return
      storage.set(devicesKey(inboxId, chatId), JSON.stringify([...known].filter((id) => !removed.includes(id))))
    },
  }
  const held: HeldTexts = {
    list() {
      const texts = readJson(storage, heldKey(inboxId))
      return Array.isArray(texts) ? texts.filter(isHeldText) : []
    },
    put(text) {
      storage.set(heldKey(inboxId), JSON.stringify([...held.list().filter((item) => item.id !== text.id), text]))
    },
    drop(id) {
      const left = held.list().filter((item) => item.id !== id)
      if (left.length === 0) storage.remove(heldKey(inboxId))
      else storage.set(heldKey(inboxId), JSON.stringify(left))
    },
  }
  const revoked: RevokedCleanupMemory = {
    read() {
      const cleanup = readJson(storage, revokedKey(inboxId))
      return isCleanup(cleanup) ? cleanup : null
    },
    write(cleanup) {
      if (cleanup) storage.set(revokedKey(inboxId), JSON.stringify(cleanup))
      else storage.remove(revokedKey(inboxId))
    },
  }
  return { devices, held, revoked }
}
