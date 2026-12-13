import * as Linking from 'expo-linking'

import { BUILD_FLAGS } from '@/core/build-flags'
import { $account, loadAccount } from '@/features/account/data-access/account-store'
import { rememberInvite } from '@/features/chats/data-access/pending-invite'
import { invitePath } from '@/features/chats/util/invite'
import { $developerMode } from '@/features/dev/dev-mode'
import { decideIncomingLink } from '@/features/links/incoming-link'

// Every link that opens the app passes here first (expo-router). An invite — the web address people
// send, `https://lunko.app/i/…`, or the app's own `lunko://chats/invite?…` — becomes the invite
// screen. Before sign-in that screen does not exist yet, so the invite waits on this phone and
// opens right after sign-in, instead of being lost. Any other link opens only what
// src/features/links/incoming-link.ts allows; everything else lands on the start screen.

/** The app's own launch address, as the router builds it when nothing opened the app. */
function launchUrl(): string | undefined {
  try {
    return Linking.createURL('/')
  } catch {
    return undefined
  }
}

export async function redirectSystemPath({ initial, path }: { initial: boolean; path: string }): Promise<string> {
  try {
    const decision = decideIncomingLink(path, {
      developerMode: BUILD_FLAGS.deviceTools && $developerMode.get(),
      launchUrl: launchUrl(),
    })
    if (decision.kind === 'launch') return path
    if (decision.kind === 'open') return decision.href
    // At a cold start the account is still being read.
    if (initial) await loadAccount()
    if ($account.get().status === 'ready') return invitePath(decision.invite)
    rememberInvite(decision.invite)
    return '/'
  } catch {
    return '/'
  }
}
