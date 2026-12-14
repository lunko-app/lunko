import { useStore } from '@nanostores/react'
import * as SecureStore from 'expo-secure-store'
import { atom, computed } from 'nanostores'

import { assertNotWiping, noteAccountSaved, startResumed } from '@/features/account/data-access/wipe-guard'
import { type AccountProfile, cleanDisplayName, parseProfile } from '@/features/account/util/profile'
import { isReaderLanguage, PHONE_READER_LANGUAGE } from '@/features/chats/util/reader-language'

// The account on this phone: the handle Lunko Edge registered for the device key, the display
// name (any language; Edge never receives it) and the language the person reads chats in. It sits
// in the secure store next to the device key.

const STORE_KEY = 'account.profile'

export type AccountState = { status: 'loading' } | { status: 'new' } | { status: 'ready'; profile: AccountProfile }

export const $account = atom<AccountState>({ status: 'loading' })

/**
 * The language a device without an account speaks: the computer before a phone links it keeps its own
 * pick. Nothing sets it on a phone, where sign-in asks for the language.
 */
export const $deviceLanguage = atom<string | null>(null)

/** The language incoming texts are translated into: the account's choice, else the device's, else the phone's. */
export const $readerLanguage = computed([$account, $deviceLanguage], (account, device) =>
  account.status === 'ready' ? account.profile.language : (device ?? PHONE_READER_LANGUAGE),
)

let loading: Promise<void> | null = null

/** Reads the account once at start-up; the app shows sign-in until there is one. */
export function loadAccount(): Promise<void> {
  if (!loading) {
    // A wipe left unfinished is finished first (early-account.native.ts), so its account is never read back.
    loading = startResumed()
      .then(() => SecureStore.getItemAsync(STORE_KEY))
      .then((value) => {
        const profile = parseProfile(value)
        $account.set(profile ? { profile, status: 'ready' } : { status: 'new' })
      })
      .catch(() => $account.set({ status: 'new' }))
  }
  return loading
}

export async function saveAccount(profile: AccountProfile): Promise<void> {
  // A wipe of the phone is running: an account saved now would outlive it.
  assertNotWiping()
  const clean = { ...profile, displayName: cleanDisplayName(profile.displayName, profile.handle) }
  await SecureStore.setItemAsync(STORE_KEY, JSON.stringify({ v: 1, ...clean }))
  noteAccountSaved()
  $account.set({ profile: clean, status: 'ready' })
}

/** Menu's «Language»: chats are translated into it and the app speaks it, at once and after a restart. */
export async function chooseLanguage(code: string): Promise<void> {
  const account = $account.get()
  if (account.status !== 'ready' || !isReaderLanguage(code) || account.profile.language === code) return
  await saveAccount({ ...account.profile, language: code })
}

/** Account deletion: the profile leaves the phone and the app shows sign-in again. */
export async function forgetAccount(): Promise<void> {
  try {
    await SecureStore.deleteItemAsync(STORE_KEY)
  } finally {
    loading = Promise.resolve()
    $account.set({ status: 'new' })
  }
}

export function useAccount(): AccountState {
  return useStore($account)
}

export function useReaderLanguage(): string {
  return useStore($readerLanguage)
}
