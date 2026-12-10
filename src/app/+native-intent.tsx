import { $account, loadAccount } from '@/features/account/data-access/account-store'
import { rememberInvite } from '@/features/chats/data-access/pending-invite'
import { invitePath, readInvite } from '@/features/chats/util/invite'

// Every link that opens the app passes here first (expo-router). An invite — the web address people
// send, `https://lunko.app/i/…`, or the app's own `lunko://chats/invite?…` — becomes the invite
// screen. Before sign-in that screen does not exist yet, so the invite waits on this phone and
// opens right after sign-in, instead of being lost.

/** Our site's other pages never open the app; an address there that is not an invite opens its start. */
const OUR_SITE = /^https:\/\/(?:www\.)?lunko\.app(?:[/?#]|$)/i

export async function redirectSystemPath({ initial, path }: { initial: boolean; path: string }): Promise<string> {
  try {
    const invite = readInvite(path)
    if (!invite) return OUR_SITE.test(path) ? '/' : path
    // At a cold start the account is still being read.
    if (initial) await loadAccount()
    if ($account.get().status === 'ready') return invitePath(invite)
    rememberInvite(invite)
    return '/'
  } catch {
    return '/'
  }
}
