import * as SecureStore from 'expo-secure-store'

import type { MessagingSession } from '@/adapters/messaging/xmtp'
import { $account } from '@/features/account/data-access/account-store'
import { bindInbox } from '@/features/account/data-access/edge-account'
import { formatError } from '@/features/wallet/util/format-error'

// Lunko Edge keeps "@name → inbox" so that a friend's phone can check the name of the person it
// chats with (IDENTITY «Модель облікового запису»). The phone links its own inbox once, after the
// first connection; a new inbox (a new install) links again.

/** `<handle>:<inbox>` of the last link Edge confirmed. */
const LINKED_KEY = 'messaging.inbox-linked'

let linking: Promise<void> | null = null

/** Account deletion: the mark of the last link leaves the phone. */
export async function forgetInboxLink(): Promise<void> {
  await SecureStore.deleteItemAsync(LINKED_KEY)
}

export function linkInboxToName(session: MessagingSession): Promise<void> {
  if (linking) return linking
  linking = (async () => {
    const account = $account.get()
    if (account.status !== 'ready') return
    const marker = `${account.profile.handle}:${session.inboxId}`
    if ((await SecureStore.getItemAsync(LINKED_KEY)) === marker) return
    const result = await bindInbox(account.profile.handle, session.inboxId, (text) => session.signWithIdentity(text))
    if (result.status === 'bound') {
      await SecureStore.setItemAsync(LINKED_KEY, marker)
      console.log('[inbox] the @name is linked to this inbox on Lunko Edge')
    } else {
      console.log('[inbox] Lunko Edge cannot link names to inboxes yet; the next start asks again')
    }
  })()
    .catch((error: unknown) => {
      // The technical reason goes to the device log only (B-09); the next start asks again.
      console.warn('[inbox] link not saved:', formatError(error))
    })
    .finally(() => {
      linking = null
    })
  return linking
}
