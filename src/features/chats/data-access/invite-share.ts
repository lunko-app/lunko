import { Linking, Platform, Share } from 'react-native'

import { InviteNative, type PickedPhone, type ShareTarget } from '../../../../modules/invite-native'

export { whatsAppNumber } from '@/features/chats/util/invite'

// The ways the invite sheet sends a link. On Android the native module sends the text straight into
// a messenger, an SMS or an e-mail, picks one phone number and handles the clipboard; where there is
// no module (iOS, web, tests) the system's own share menu and links stand in.

export type { PickedPhone, ShareTarget }

/** The messengers the sheet offers, in this order; the first three installed show as tiles. */
const MESSENGERS = [
  'org.telegram.messenger',
  'org.telegram.messenger.web',
  'com.whatsapp',
  'com.whatsapp.w4b',
  'com.viber.voip',
  'org.thoughtcrime.securesms',
  'com.facebook.orca',
]

const TILES = 3

/** Telegram from the store and from its site, or WhatsApp and WhatsApp Business: one tile each. */
function family(packageName: string): string {
  if (packageName.startsWith('org.telegram.')) return 'telegram'
  if (packageName.startsWith('com.whatsapp')) return 'whatsapp'
  return packageName
}

export async function installedMessengers(iconSize: number): Promise<ShareTarget[]> {
  if (!InviteNative) return []
  try {
    const seen = new Set<string>()
    return (await InviteNative.installedTargets(MESSENGERS, iconSize))
      .filter((target) => {
        const name = family(target.packageName)
        if (seen.has(name)) return false
        seen.add(name)
        return true
      })
      .slice(0, TILES)
  } catch {
    return []
  }
}

/** The text straight into one app, or the system's share menu when no app is named. */
export async function shareText(packageName: string | null, text: string, subject: string): Promise<void> {
  if (InviteNative) return InviteNative.shareTo(packageName, text, subject)
  await Share.share({ message: text, title: subject })
}

export function canSendSms(): boolean {
  return InviteNative ? InviteNative.canSendSms() : Platform.OS !== 'web'
}

export function canSendEmail(): boolean {
  return InviteNative ? InviteNative.canSendEmail() : true
}

export async function sendSms(number: string | null, text: string): Promise<void> {
  if (InviteNative) return InviteNative.sendSms(number, text)
  const separator = Platform.OS === 'ios' ? '&' : '?'
  await Linking.openURL(`sms:${number ?? ''}${separator}body=${encodeURIComponent(text)}`)
}

export async function sendEmail(subject: string, text: string): Promise<void> {
  if (InviteNative) return InviteNative.sendEmail(subject, text)
  await Linking.openURL(`mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text)}`)
}

/** WhatsApp's own link to a chat with a number, with the text ready. */
export async function sendWhatsApp(digits: string, text: string): Promise<void> {
  await Linking.openURL(`https://wa.me/${digits}?text=${encodeURIComponent(text)}`)
}

export const canCopy = InviteNative !== null
export const canPickContact = InviteNative !== null

export async function copyText(text: string): Promise<void> {
  if (!InviteNative) throw new Error('No clipboard in this build')
  await InviteNative.copyText(text)
}

export async function pickPhone(): Promise<PickedPhone | null> {
  return InviteNative ? InviteNative.pickPhone() : null
}

/** Whether the clipboard may hold a link, without reading it. */
export async function clipboardMayHoldLink(): Promise<boolean> {
  if (!InviteNative) return false
  try {
    return await InviteNative.clipboardMayHoldLink()
  } catch {
    return false
  }
}

/** The clipboard's text, read only after the person asked for it. */
export async function readClipboardText(): Promise<string | null> {
  if (!InviteNative) return null
  try {
    return await InviteNative.readClipboardText()
  } catch {
    return null
  }
}
