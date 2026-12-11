// Adapter port for native invite targets, one-contact picker and explicit clipboard actions (T-212, A-02).

export interface ShareTarget {
  readonly packageName: string
  readonly label: string
  /** Launcher icon as a PNG data URL. */
  readonly icon: string
}

export interface PickedPhone {
  readonly name: string
  readonly phone: string
  readonly type: 'mobile' | 'home' | 'work' | 'other'
}

export interface InviteNativePort {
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
