import { createMMKV } from 'react-native-mmkv'

import { clearAppCache } from '@/adapters/cache/app-cache'
import { privateRings } from '@/adapters/rings/private-rings'
import { forgetLocalWallpaper } from '@/adapters/wallpaper/local-wallpaper'
import { forgetAccount } from '@/features/account/data-access/account-store'
import { forgetDeviceKey } from '@/features/account/data-access/device-key'
import { deleteAccountOnEdge } from '@/features/account/data-access/edge-account'
import { forgetChatsOnDevice } from '@/features/chats/data-access/chat-directory'
import { forgetClearedChats } from '@/features/chats/data-access/cleared-chats'
import { forgetInboxLink } from '@/features/messaging/data-access/inbox-binding'
import {
  endMessagingErase,
  eraseSharedMessaging,
  openSharedMessaging,
} from '@/features/messaging/data-access/shared-messaging'
import { forgetPracticeVault } from '@/features/practice-vault-gate/gate'
import { resetFeatures } from '@/features/my-lunko/data-access/features-store'
import { resetLayout } from '@/features/my-lunko/data-access/layout-store'
import { forgetSavedOnDevice } from '@/features/saved/data-access/saved-store'
import { forgetSpacesOnDevice } from '@/features/spaces/data-access/spaces-directory'
import { formatError } from '@/features/wallet/util/format-error'
import { resetLook } from '@/ui/look'

// Account deletion: Lunko Edge deletes the @name, the inbox link and the bound wallet first; then
// this phone wipes everything it keeps for the account — chats and their keys, the device key, the
// profile, contacts, invite codes, settings, the wallet session, the practice account, the cache
// folder (copies of picked photos among other things) and, in a build with the optional module, its
// key. Without Edge's yes nothing on the phone changes, so the person never ends up with a name that
// is still theirs and a phone that forgot it.

/**
 * Every key-value store of the app (react-native-mmkv ids), wiped whole. A test reads every store id
 * in the app and fails when one is in neither this list nor `KEPT_ON_PURPOSE`.
 */
export const PHONE_STORES = [
  'app',
  'lunko-currency',
  'lunko-dev',
  'lunko-features',
  'lunko-layout',
  'lunko-look',
  'lunko-money',
  'lunko-pay',
  'lunko-saved',
  'lunko-spaces',
  'lunko-wallet-link',
] as const

/**
 * Stores that outlive account deletion, each with its reason. Empty: everything the app keeps on the
 * phone belongs to the account and goes with it.
 */
export const KEPT_ON_PURPOSE: Readonly<Record<string, string>> = Object.freeze({})

/** What the screen passes in: the steps that live in React hooks. */
export interface DeletionHooks {
  /** Forgets the wallet session on this phone (the wallet itself and its funds are untouched). */
  forgetWallet(): Promise<void>
  /** Drops what the screens loaded into memory (balances, prices). */
  forgetLoaded(): void
}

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
  const results = [
    await step('messaging', () => eraseSharedMessaging(peers)),
    // Before the contacts: the marks of cleared chats are found through them too.
    await step('cleared chats', () => forgetClearedChats(peers)),
    await step('contacts', forgetChatsOnDevice),
    await step('saved', forgetSavedOnDevice),
    await step('spaces', forgetSpacesOnDevice),
    await step('inbox link', forgetInboxLink),
    await step('practice account', privateRings.forget),
    await step('module key', forgetPracticeVault),
    await step('wallpaper', forgetLocalWallpaper),
    await step('wallet', hooks.forgetWallet),
    await step('cache', clearAppCache),
    ...(await Promise.all(PHONE_STORES.map((id) => step(`store ${id}`, () => createMMKV({ id }).clearAll())))),
    await step('look defaults', () => {
      resetLook()
      resetLayout()
      resetFeatures()
    }),
    await step('device key', forgetDeviceKey),
    await step('memory', hooks.forgetLoaded),
  ]
  // Last: the app goes back to the welcome screen, where a new account may open its own chats.
  results.push(await step('profile', forgetAccount))
  endMessagingErase()
  return { wiped: results.every(Boolean) }
}
