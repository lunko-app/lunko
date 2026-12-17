import type { ChatSummary } from '@/adapters/messaging/port'
import type { Features } from '@/features/my-lunko/util/features'

export interface NoticeState {
  after: number
  // Local only: the highest incoming time already considered for each peer.
  seen: Record<string, number>
}

export function nextNotice(
  chats: readonly ChatSummary[],
  previous: NoticeState,
  read: Record<string, number>,
  features: Pick<Features, 'money' | 'lens'>,
) {
  const seen = { ...previous.seen }
  let notice: 'message' | 'request' | null = null
  for (const { consent, peerInboxId: peer, last } of chats) {
    if (!last || last.fromMe || last.delivery || consent === 'denied') continue
    const time = last.sentAt.getTime()
    if (!Number.isFinite(time) || time <= Math.max(previous.after, read[peer] ?? 0, seen[peer] ?? 0)) continue
    seen[peer] = time
    // Hidden identity handshakes are not messages. A first invitation is silent.
    if (last.text.startsWith('lunko://name?')) continue
    if (last.text.startsWith('lunko://hello?') && consent !== 'unknown') continue
    if (last.text.startsWith('lunko://asset') && !features.lens) continue
    if (
      last.text.startsWith('lunko://') &&
      !last.text.startsWith('lunko://hello?') &&
      !last.text.startsWith('lunko://asset') &&
      !features.money
    )
      continue
    if (consent === 'allowed') notice = 'message'
    else notice ??= 'request'
  }
  return { notice, seen }
}
