import * as Linking from 'expo-linking'

import { BUILD_FLAGS } from '@/core/build-flags'
import { $account, loadAccount } from '@/features/account/data-access/account-store'
import { rememberInvite } from '@/features/chats/data-access/pending-invite'
import { invitePath } from '@/features/chats/util/invite'
import { $developerMode } from '@/features/dev/dev-mode'
import { decideIncomingLink } from '@/features/links/incoming-link'
import { $features } from '@/features/my-lunko/data-access/features-store'
import { launchRoute } from '@/features/my-lunko/util/start-route'

// Every link that opens the app passes here first (expo-router). An invite — the web address people
// send, `https://lunko.app/i/…`, or the app's own `lunko://chats/invite?…` — becomes the invite
// screen. Before sign-in that screen does not exist yet, so the invite waits on this phone and
// opens right after sign-in, instead of being lost. Any other link opens only what
// src/features/links/incoming-link.ts allows; everything else lands on the start screen.
//
// A cold start from the home screen opens the start tab the person chose straight away: the root is
// Money's address, and drawing Money first only to move on to Chats made every start slower.

/** The app's own launch address, as the router builds it when nothing opened the app. */
function launchUrl(): string | undefined {
  try {
    return Linking.createURL('/')
  } catch {
    return undefined
  }
}

/** The start tab of a signed-in person at a cold start, or `path` itself before sign-in and for Money. */
async function startTab(path: string): Promise<string> {
  await loadAccount()
  if ($account.get().status !== 'ready') return path
  return launchRoute($features.get()) ?? path
}

export async function redirectSystemPath({ initial, path }: { initial: boolean; path: string }): Promise<string> {
  try {
    const decision = decideIncomingLink(path, {
      developerMode: BUILD_FLAGS.deviceTools && $developerMode.get(),
      launchUrl: launchUrl(),
    })
    if (decision.kind === 'launch') return initial ? await startTab(path) : path
    // A link that opens nothing of its own (a forged one, another page of our site) lands on the start tab the
    // person chose, whether the app was running or not; never on Money only because Money is the root.
    if (decision.kind === 'open') return decision.href === '/' ? await startTab('/') : decision.href
    // At a cold start the account is still being read.
    if (initial) await loadAccount()
    if ($account.get().status === 'ready') return invitePath(decision.invite)
    rememberInvite(decision.invite)
    return '/'
  } catch {
    return '/'
  }
}
