import { DESKTOP_COPY } from '@/desktop/desktop-copy'
import { NOTIFICATION_COPY } from '@/features/notifications/notification-copy'
import { DEVICES_COPY } from '@/features/account/devices-copy'
import { LINK_COPY } from '@/features/account/link-copy'
import { RECOVERY_COPY } from '@/features/account/recovery-copy'
import { RECOVERY_KEY_COPY } from '@/features/account/recovery-key-copy'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { FIND_COPY } from '@/features/chats/find-copy'
import { INVITE_COPY } from '@/features/chats/invite-copy'
import { FEEDBACK_COPY } from '@/features/feedback/feedback-copy'
import { LENS_COPY } from '@/features/lens/lens-copy'
import { DURESS_COPY } from '@/features/lock/duress-copy'
import { LOCK_COPY } from '@/features/lock/lock-copy'
import { MARKET_COPY } from '@/features/market/market-copy'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import { ONBOARDING_COPY } from '@/features/onboarding/onboarding-copy'
import { PAY_COPY } from '@/features/pay/pay-copy'
import { SAFETY_COPY } from '@/features/safety/safety-copy'
import { SAVED_COPY } from '@/features/saved/saved-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import { SWAP_COPY } from '@/features/swap/swap-copy'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import type { Catalog } from '@/i18n/catalog'
import { CATALOGS } from '@/i18n/catalogs'
import type { CatalogLanguage } from '@/i18n/languages'
import { KIT_COPY } from '@/ui/kit-copy'

// Which part of a catalog translates which source dictionary. A source dictionary is found by
// identity, so the files next to the screens stay as they are.

type Part = Exclude<keyof Catalog, 'languageNames' | 'format' | 'risk'>

const PARTS = new Map<object, Part>([
  [CHATS_COPY, 'chats'],
  [DESKTOP_COPY, 'desktop'],
  [INVITE_COPY, 'invite'],
  [FIND_COPY, 'find'],
  [LENS_COPY, 'lens'],
  [LOCK_COPY, 'lock'],
  [DURESS_COPY, 'duress'],
  [MARKET_COPY, 'market'],
  [MARKET_SCREEN_COPY, 'marketScreen'],
  [ONBOARDING_COPY, 'onboarding'],
  [RECOVERY_COPY, 'recovery'],
  [RECOVERY_KEY_COPY, 'recoveryKey'],
  [NOTIFICATION_COPY, 'notifications'],
  [DEVICES_COPY, 'devices'],
  [LINK_COPY, 'link'],
  [PAY_COPY, 'pay'],
  [SAFETY_COPY, 'safety'],
  [FEEDBACK_COPY, 'feedback'],
  [MY_LUNKO_COPY, 'myLunko'],
  [SAVED_COPY, 'saved'],
  [SPACES_COPY, 'spaces'],
  [SETTINGS_COPY, 'settings'],
  [SWAP_COPY, 'swap'],
  [MONEY_COPY, 'money'],
  [KIT_COPY, 'kit'],
])

/** The catalog's translation of a source dictionary, or undefined for a dictionary no catalog knows. */
export function translatedCopy<T>(source: object, language: CatalogLanguage): T | undefined {
  const part = PARTS.get(source)
  return part ? (CATALOGS[language][part] as T) : undefined
}
