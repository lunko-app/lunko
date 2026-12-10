import { requireOptionalNativeModule } from 'expo'

/** A messenger installed on the phone that takes a text, with its own name and icon. */
export interface ShareTarget {
  packageName: string
  label: string
  /** The launcher icon as a PNG data URL. */
  icon: string
}

export interface PickedPhone {
  name: string
  phone: string
  type: 'mobile' | 'home' | 'work' | 'other'
}

interface InviteNativeModule {
  installedTargets(packages: string[], iconSize: number): Promise<ShareTarget[]>
  shareTo(packageName: string | null, text: string, subject: string | null): Promise<void>
  canSendSms(): boolean
  canSendEmail(): boolean
  sendSms(number: string | null, text: string): Promise<void>
  sendEmail(subject: string, text: string): Promise<void>
  pickPhone(): Promise<PickedPhone | null>
  copyText(text: string): Promise<void>
  clipboardMayHoldLink(): Promise<boolean>
  readClipboardText(): Promise<string | null>
}

/** The native module, or null in a build without it (iOS, web, tests, an older development client). */
export const InviteNative = requireOptionalNativeModule<InviteNativeModule>('InviteNative')
