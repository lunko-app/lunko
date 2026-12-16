import { openPhoneStore } from '@/adapters/storage/phone-store'
import { isWiping } from '@/features/account/data-access/wipe-guard'
import { isReaderLanguage } from '@/features/chats/util/reader-language'

// The language picked on the first screen of sign-in, kept the moment it is picked. The account takes it only at
// the end of sign-in; an app closed before that (on «Your account is back», before «Continue») still opens the
// account in it, not in the phone's language. It sits in an encrypted store, so a wipe of the phone and an
// account deletion take it too; while one runs, what the store still holds belongs to the account being wiped.

const KEY = 'sign-in.language'
const storage = openPhoneStore('app')

/** The language picked at sign-in, if one was picked and is still one sign-in offers. */
export function signInLanguage(): string | null {
  // The welcome screen shows at once after a deletion, before the wipe reaches the stores.
  if (isWiping()) return null
  const saved = storage.getString(KEY)
  return saved && isReaderLanguage(saved) ? saved : null
}

export function keepSignInLanguage(code: string): void {
  if (isReaderLanguage(code)) storage.set(KEY, code)
}
