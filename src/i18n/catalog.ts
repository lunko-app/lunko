import type { DesktopCopy } from '@/desktop/desktop-copy'
import type { NotificationCopy } from '@/features/notifications/notification-copy'
import type { DevicesCopy } from '@/features/account/devices-copy'
import type { LinkCopy } from '@/features/account/link-copy'
import type { RecoveryCopy } from '@/features/account/recovery-copy'
import type { RecoveryKeyCopy } from '@/features/account/recovery-key-copy'
import type { ChatsCopy } from '@/features/chats/chats-copy'
import type { FindCopy } from '@/features/chats/find-copy'
import type { InviteCopy } from '@/features/chats/invite-copy'
import type { LensCopy } from '@/features/lens/lens-copy'
import type { DuressCopy } from '@/features/lock/duress-copy'
import type { LockCopy } from '@/features/lock/lock-copy'
import type { FeedbackCopy } from '@/features/feedback/feedback-copy'
import type { MarketCopy } from '@/features/market/market-copy'
import type { MarketScreenCopy } from '@/features/market/market-screen-copy'
import type { RiskCopy } from '@/features/market/util/risk-signals'
import type { MyLunkoCopy } from '@/features/my-lunko/my-lunko-copy'
import type { OnboardingCopy } from '@/features/onboarding/onboarding-copy'
import type { PayCopy } from '@/features/pay/pay-copy'
import type { SafetyCopy } from '@/features/safety/safety-copy'
import type { SavedCopy } from '@/features/saved/saved-copy'
import type { SettingsCopy } from '@/features/settings/settings-copy'
import type { SpacesCopy } from '@/features/spaces/spaces-copy'
import type { SwapCopy } from '@/features/swap/swap-copy'
import type { MoneyCopy } from '@/features/wallet/money-copy'
import type { KitCopy } from '@/ui/kit-copy'

// One interface language besides English and Ukrainian: every feature's dictionary, the names of
// the languages people read in, and the words the number and date formatters need. The type is the
// completeness check — a line missing from a catalog fails `tsc`.

/** The reader languages the chats name in a sentence ("translated from …"). */
export const NAMED_LANGUAGES = [
  'ar',
  'cs',
  'de',
  'en',
  'es',
  'et',
  'fr',
  'hi',
  'id',
  'it',
  'ja',
  'ko',
  'lt',
  'lv',
  'nl',
  'pl',
  'pt',
  'ro',
  'ru',
  'sv',
  'th',
  'tr',
  'uk',
  'vi',
  'zh',
] as const

export type NamedLanguage = (typeof NAMED_LANGUAGES)[number]

export interface FormatWords {
  /** Missing market data, never zero. */
  noData: string
  /** Before a clock time: "as of 14:02". */
  asOf: string
  /** Short units after a shortened amount, with their own leading space when the language puts one. */
  units: { trillion: string; billion: string; million: string; thousand: string }
  /** A pool's age as a lower bound: "3+ days". */
  age: {
    underHour: string
    hours: (n: number) => string
    days: (n: number) => string
    months: (n: number) => string
    years: (n: number) => string
  }
}

export interface Catalog {
  chats: ChatsCopy
  /** The computer's own lines: its panes, its window and Saved without the phone. */
  desktop: DesktopCopy
  /** Inviting a friend: the sheet, one contact, an invite that waited through install and sign-in. */
  invite: InviteCopy
  lens: LensCopy
  /** The app lock: Menu's screen, choosing a PIN, the lock layer, «Forgot your PIN?». */
  lock: LockCopy
  /** The duress PIN: what it wipes, what stays, the recovery key check. */
  duress: DuressCopy
  find: FindCopy
  market: MarketCopy
  marketScreen: MarketScreenCopy
  /** The risk signals of a Living Card: signals, never a verdict. */
  risk: RiskCopy
  onboarding: OnboardingCopy
  /** The recovery key: after sign-up, in Menu, and «I already have an account». */
  recovery: RecoveryCopy
  /** The recovery key of 1.3.0: the key on view, the check of two groups, the fingerprint, the move, a new phone. */
  recoveryKey: RecoveryKeyCopy
  /** Menu → Notifications: the opt-in, its explanation, the alerts themselves and their Android channels. */
  notifications: NotificationCopy
  /** Menu → Devices: where the account is open, and revoking a device with the recovery key. */
  devices: DevicesCopy
  /** Joining an account by QR: on the new device and on the device that scans. */
  link: LinkCopy
  pay: PayCopy
  /** Block, report and account deletion. */
  safety: SafetyCopy
  /** Feedback to the LUNKO team. */
  feedback: FeedbackCopy
  myLunko: MyLunkoCopy
  saved: SavedCopy
  spaces: SpacesCopy
  settings: SettingsCopy
  swap: SwapCopy
  money: MoneyCopy
  kit: KitCopy
  /** Each named reader language in this language, the way a sentence of the chats uses it. */
  languageNames: Record<NamedLanguage, string>
  format: FormatWords
}
