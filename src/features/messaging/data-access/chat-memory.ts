import type { ChatDevicesMemory, HeldText, HeldTexts } from '@/adapters/messaging/new-devices'
import { openPhoneStore, type PhoneStore } from '@/adapters/storage/phone-store'

// What the phone keeps for the new-device check of the messaging adapter (new-devices.ts), per account: the devices
// each one-to-one chat holds, and a text the adapter took off the library for a moment. In the encrypted store
// `lunko-chats`, which a wipe of the phone empties with the account's other data.

const STORE_ID = 'lunko-chats'
// Older lists inferred membership from the device clock. Recheck them once.
const devicesKey = (inboxId: string, chatId: string) => `devices.verified.${inboxId}.${chatId}`
const heldKey = (inboxId: string) => `held.${inboxId}`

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

/** The account's memory of its chats; `storage` is for tests. */
export function chatMemoryOf(
  inboxId: string,
  storage: PhoneStore = openPhoneStore(STORE_ID),
): { devices: ChatDevicesMemory; held: HeldTexts } {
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
  return { devices, held }
}
