// «Wipe this phone»: every step of account deletion except Lunko Edge, without the network. The duress PIN,
// «Forgot PIN» and account deletion without a connection all take this path; account deletion takes it after
// Edge's yes.
//
// Order:
// 1. The guard and the mark, synchronously and first: the wipe's id and steps in the open store `lunko-wipe`.
//    While the guard stands, no messaging session opens and no account is created.
// 2. Keys first, in one native call: every Keystore key of the app, then the whole secure store file.
// 3. Memory and the welcome screen: messaging stops, loaded data, the wallet session on this phone (the wallet
//    is not opened), the account becomes new — the welcome screen shows within a second.
// 4. Files: the messaging database folder, Saved, wallpaper, cache and every other kept record.
// 5. Key-value stores, then the default look, layout and features.
// 6. The translator: its language models (they tell which languages the person reads) and its files.
// 7. The guard lifts after step 6; the mark goes only when every step went through. A failed step runs again
//    at the next start, before any screen, and only while no new account was made since.
//
// Not touched: the wallet and its money, the account on Edge (with a recovery key and `leave`, Edge only closes this
// phone's key), the old inbox on the messaging server, copies with the people one wrote to, and what the person
// saved outside LUNKO.

import { createMMKV } from 'react-native-mmkv'

import { appLockNative } from '@/adapters/app-lock/app-lock'
import { ENCRYPTED_STORES, rekeyPhoneStores } from '@/adapters/storage/phone-store'
import { clearAppCache } from '@/adapters/cache/app-cache'
import { privateRings } from '@/adapters/rings/private-rings'
import { onDeviceTranslation } from '@/adapters/translate/on-device'
import { forgetWalletOnDevice } from '@/adapters/wallet/forget-wallet'
import { forgetLocalWallpaper } from '@/adapters/wallpaper/local-wallpaper'
import { forgetAccount } from '@/features/account/data-access/account-store'
import { forgetDeviceKey, loadDeviceKey } from '@/features/account/data-access/device-key'
import { leaveOnEdge } from '@/features/account/data-access/edge-devices'
import { forgetRecovery, hasRecoveryKey } from '@/features/account/data-access/recovery-store'
import {
  dropWipeMark,
  readWipeMark,
  setWipeGuard,
  WIPE_STEPS,
  WIPE_STORE_ID,
  type WipeMark,
  type WipeStep,
  writeWipeMark,
} from '@/features/account/data-access/wipe-guard'
import { forgetChatsOnDevice } from '@/features/chats/data-access/chat-directory'
import { forgetClearedChats } from '@/features/chats/data-access/cleared-chats'
import { forgetTranslationsInMemory } from '@/features/chats/util/translation-cache'
import { LOCK_STORE_ID } from '@/features/lock/data-access/lock-core'
import { forgetAppLock } from '@/features/lock/data-access/lock-store'
import { forgetInboxLink } from '@/features/messaging/data-access/inbox-binding'
import { dropSharedMessaging, endMessagingErase } from '@/features/messaging/data-access/shared-messaging'
import { resetFeatures } from '@/features/my-lunko/data-access/features-store'
import { resetLayout } from '@/features/my-lunko/data-access/layout-store'
import { forgetPracticeVault } from '@/features/practice-vault-gate/gate'
import { forgetSavedOnDevice } from '@/features/saved/data-access/saved-store'
import { forgetSpacesOnDevice } from '@/features/spaces/data-access/spaces-directory'
import { formatError } from '@/features/wallet/util/format-error'
import { resetLook } from '@/ui/look'

/**
 * Every key-value store of the app (react-native-mmkv ids), wiped whole: the encrypted ones and the lock's open
 * one. A test reads every store id in the app and fails when one is in neither this list nor `KEPT_ON_PURPOSE`.
 */
export const PHONE_STORES = [...ENCRYPTED_STORES, LOCK_STORE_ID] as const

/** Stores that outlive a wipe, each with its reason. */
export const KEPT_ON_PURPOSE: Readonly<Record<string, string>> = Object.freeze({
  [WIPE_STORE_ID]: 'the mark of an unfinished wipe, so the next start finishes it; no personal data',
})

/** What the caller passes in: the steps that live in React hooks. */
export interface WipeHooks {
  /** Forgets the wallet session on this phone (the wallet itself and its funds are untouched). */
  forgetWallet(): Promise<void>
  /** Drops what the screens loaded into memory (balances, prices). */
  forgetLoaded(): void
}

export { isWiping, onWipeGuard, WIPE_STEPS, WIPE_STORE_ID } from '@/features/account/data-access/wipe-guard'
export type { WipeStep } from '@/features/account/data-access/wipe-guard'

async function attempt(name: string, work: () => Promise<unknown> | unknown): Promise<boolean> {
  try {
    await work()
    return true
  } catch (error) {
    // The device log names the step only, never what it held.
    console.warn(`[wipe] step "${name}" failed:`, formatError(error))
    return false
  }
}

async function all(parts: [string, () => Promise<unknown> | unknown][]): Promise<boolean> {
  const results: boolean[] = []
  for (const [name, work] of parts) results.push(await attempt(name, work))
  return results.every(Boolean)
}

function runStep(step: WipeStep, hooks: WipeHooks): Promise<boolean> {
  switch (step) {
    case 'keys':
      return all([
        ['native keys', () => appLockNative().wipeKeys()],
        ['lock', forgetAppLock],
      ])
    case 'memory':
      return all([
        ['messaging', dropSharedMessaging],
        ['translations', forgetTranslationsInMemory],
        ['loaded', hooks.forgetLoaded],
        ['wallet', hooks.forgetWallet],
        ['profile', forgetAccount],
      ])
    case 'files':
      return all([
        [
          'messaging database',
          async () => {
            // eslint-disable-next-line @typescript-eslint/no-require-imports
            const adapter = require('@/adapters/messaging/xmtp') as typeof import('@/adapters/messaging/xmtp')
            await adapter.forgetMessagingOnDevice()
          },
        ],
        // Before the contacts: the marks of cleared chats are found through them too.
        ['cleared chats', () => forgetClearedChats([])],
        ['contacts', forgetChatsOnDevice],
        ['saved', forgetSavedOnDevice],
        ['spaces', forgetSpacesOnDevice],
        ['inbox link', forgetInboxLink],
        ['practice account', privateRings.forget],
        ['module key', forgetPracticeVault],
        ['wallpaper', forgetLocalWallpaper],
        // The hook above forgets the session in memory too; this also covers a wipe finished at start.
        ['wallet connection', forgetWalletOnDevice],
        ['device key', forgetDeviceKey],
        ['recovery key', forgetRecovery],
        ['cache', clearAppCache],
      ])
    case 'stores':
      return all([
        // Emptied, and encrypted again under a fresh key: the old key went with the secure store.
        ['stores', rekeyPhoneStores],
        ['lock store', () => createMMKV({ id: LOCK_STORE_ID }).clearAll()],
        [
          'look defaults',
          () => {
            resetLook()
            resetLayout()
            resetFeatures()
          },
        ],
      ])
    case 'translator':
      return all([
        [
          'language models',
          async () => {
            if (!onDeviceTranslation.isInBuild()) return
            const models = await onDeviceTranslation.downloadedModels()
            for (const language of models) await onDeviceTranslation.deleteModel(language)
          },
        ],
        ['translator files', () => appLockNative().forgetTranslatorFiles()],
      ])
  }
}

async function runSteps(steps: readonly WipeStep[], hooks: WipeHooks): Promise<WipeStep[]> {
  const failed: WipeStep[] = []
  for (const step of steps) {
    if (!(await runStep(step, hooks))) failed.push(step)
  }
  return failed
}

export interface WipeOptions {
  /**
   * The account outlives this phone (the duress PIN, «Forgot PIN», wiping without a network): with a recovery key,
   * Lunko Edge closes this phone's key too, and the account's other devices see it wiped. The call starts before the
   * keys go and never holds the wipe up; without a network the key is simply gone and the recovery key closes the rest.
   */
  readonly leave?: boolean
}

async function leaveBeside(): Promise<void> {
  try {
    if (!(await hasRecoveryKey())) return
    const key = await loadDeviceKey()
    void leaveOnEdge(key).catch((error: unknown) => {
      console.warn('[wipe] Lunko Edge did not hear this phone leave:', formatError(error))
    })
  } catch {
    // No record or no key on the phone: nothing for Edge to close.
  }
}

/** Wipes LUNKO's data on this phone. The answer says whether every step went through. */
export async function wipeThisPhone(hooks: WipeHooks, options: WipeOptions = {}): Promise<{ wiped: boolean }> {
  if (options.leave) await leaveBeside()
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`
  const mark: WipeMark = { accountAfter: false, id, steps: [...WIPE_STEPS] }
  writeWipeMark(mark)
  setWipeGuard(true)
  try {
    let failed = await runSteps(mark.steps, hooks)
    // One more go right away for what failed; what still fails waits for the next start.
    if (failed.length) failed = await runSteps(failed, hooks)
    if (failed.length) writeWipeMark({ ...mark, steps: failed })
    else dropWipeMark()
    return { wiped: failed.length === 0 }
  } finally {
    endMessagingErase()
    setWipeGuard(false)
  }
}

/**
 * At start, before any screen: finishes a wipe that did not go through, over the steps it recorded. An account
 * saved since is never touched: then the mark is simply dropped.
 */
export async function resumeWipe(hooks: WipeHooks): Promise<void> {
  const mark = readWipeMark()
  if (!mark) return
  if (mark.accountAfter || mark.steps.length === 0) {
    dropWipeMark()
    return
  }
  setWipeGuard(true)
  try {
    const failed = await runSteps(mark.steps, hooks)
    if (failed.length) writeWipeMark({ ...mark, steps: failed })
    else dropWipeMark()
  } finally {
    endMessagingErase()
    setWipeGuard(false)
  }
}

/** A mark of an unfinished wipe is on the phone. */
export function hasUnfinishedWipe(): boolean {
  return readWipeMark() !== null
}
