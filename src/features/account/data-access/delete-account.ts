import { deleteAccountOnEdge } from '@/features/account/data-access/edge-account'
import { type WipeHooks, wipeThisPhone } from '@/features/account/data-access/wipe-phone'
import { forgetClearedChats } from '@/features/chats/data-access/cleared-chats'
import { eraseSharedMessaging, openSharedMessaging } from '@/features/messaging/data-access/shared-messaging'
import { formatError } from '@/features/wallet/util/format-error'

export { KEPT_ON_PURPOSE, PHONE_STORES } from '@/features/account/data-access/wipe-phone'

// Account deletion: Lunko Edge deletes the @name, the inbox link and the bound wallet first; then, while the
// network is still there, the phone leaves its messaging inbox, and then it takes the same path as «wipe this
// phone» (wipe-phone.ts): keys, memory, files, stores, the translator. Without Edge's yes nothing on the phone
// changes, so the person never ends up with a name that is still theirs and a phone that forgot it; without
// the network the deletion screen offers to wipe only this phone.

/** What the screen passes in: the steps that live in React hooks. */
export type DeletionHooks = WipeHooks

async function step(name: string, work: () => Promise<unknown> | unknown): Promise<boolean> {
  try {
    await work()
    return true
  } catch (error) {
    // The device log names the step only, never what it held.
    console.warn(`[account] deletion step "${name}" failed:`, formatError(error))
    return false
  }
}

/**
 * Deletes the account of `handle`. Throws when Lunko Edge did not delete it (no network, a refusal):
 * then the phone keeps everything. After Edge's yes the phone is wiped; a step that fails is logged
 * and the rest go on, and the answer says whether every step went through.
 */
export async function deleteAccount(handle: string, hooks: DeletionHooks): Promise<{ wiped: boolean }> {
  // The chats open before Edge forgets the account: leaving the inbox needs one more messaging token.
  await openSharedMessaging().catch(() => null)
  await deleteAccountOnEdge(handle)

  // The people of the chats, named before the erase: their marks go even when the erase fails.
  const peers: string[] = []
  const online = [
    await step('messaging', () => eraseSharedMessaging(peers)),
    await step('cleared chats', () => forgetClearedChats(peers)),
  ]
  const { wiped } = await wipeThisPhone(hooks)
  return { wiped: wiped && online.every(Boolean) }
}
