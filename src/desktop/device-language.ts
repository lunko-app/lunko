import { localStoreHub } from '@/adapters/storage/local-store'
import { $deviceLanguage } from '@/features/account/data-access/account-store'
import { isUiLanguage, type UiLanguage } from '@/i18n/languages'

// The language the computer speaks before a phone links it: the person's pick, kept in the
// computer's encrypted local store. Until they pick one, the language of Windows chooses.

const STORE = 'lunko-desktop'
const KEY = 'language'

/** Reads the pick once the local store is open. */
export function loadDeviceLanguage(): void {
  const saved = localStoreHub().store(STORE).getString(KEY)
  if (saved && isUiLanguage(saved)) $deviceLanguage.set(saved)
}

export function chooseDeviceLanguage(language: UiLanguage): void {
  localStoreHub().store(STORE).set(KEY, language)
  $deviceLanguage.set(language)
}
