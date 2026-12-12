import { atom } from 'nanostores'

// One-shot local handoff when a money command in chat names another accepted contact
// (`надішли 5 USDC @ім'я` / `send 5 USDC @handle`, T-149, P-15 (7)): opens `/chats/person?inbox=…`
// and pre-fills `PayUiSendSheet` without executing anything until the person reviews and signs.

export interface PendingChatSendDraft {
  readonly peerInboxId: string
  readonly amount: string
  readonly preferredMint: string | null
}

export const $pendingChatSend = atom<PendingChatSendDraft | null>(null)

export function consumePendingChatSend(peerInboxId: string): PendingChatSendDraft | null {
  const current = $pendingChatSend.get()
  if (!current || current.peerInboxId !== peerInboxId) return null
  $pendingChatSend.set(null)
  return current
}
