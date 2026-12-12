import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'
import { createMMKV } from 'react-native-mmkv'

import { $chatList } from '@/features/chats/data-access/chat-directory'

// Honest local unread counter for Chats (MY_LUNKO §59, C-119):
// Counts pending chat requests plus incoming messages that arrived after this phone last opened
// that conversation. Never fabricates a number.

const storage = createMMKV({ id: 'lunko-layout' })
const SEEN_KEY = 'seen-chats'

function readSeen(): Record<string, number> {
  try {
    const raw = storage.getString?.(SEEN_KEY)
    if (!raw) return {}
    const parsed = JSON.parse(raw) as Record<string, unknown>
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, number] => typeof entry[1] === 'number'),
    )
  } catch {
    return {}
  }
}

const $seenAt = atom<Record<string, number>>(readSeen())
let baselineSeeded = false

$chatList.subscribe((list) => {
  if (baselineSeeded || list.status !== 'ready') return
  baselineSeeded = true
  if (Object.keys($seenAt.get()).length === 0 && list.chats.length > 0) {
    const seeded = Object.fromEntries(
      list.chats.map((chat) => [chat.peerInboxId, (chat.last?.sentAt ?? chat.createdAt).getTime()]),
    )
    $seenAt.set(seeded)
    storage.set?.(SEEN_KEY, JSON.stringify(seeded))
  }
})

export function markChatSeen(peerInboxId: string, atMs = Date.now()) {
  const current = $seenAt.get()
  if ((current[peerInboxId] ?? 0) >= atMs) return
  const next = { ...current, [peerInboxId]: atMs }
  $seenAt.set(next)
  storage.set?.(SEEN_KEY, JSON.stringify(next))
}

export function useUnreadChatsCount(): number {
  const list = useStore($chatList)
  const seen = useStore($seenAt)

  if (list.status !== 'ready') return 0

  let unread = list.requests.length
  for (const chat of list.chats) {
    const last = chat.last
    if (!last || last.fromMe) continue
    const seenTime = seen[chat.peerInboxId] ?? 0
    if (last.sentAt.getTime() > seenTime) unread += 1
  }
  return unread
}
