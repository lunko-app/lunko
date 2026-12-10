import * as SecureStore from 'expo-secure-store'
import { atom } from 'nanostores'

import { INVITE_LIFETIME_MS, type Invite, inviteFromFields, sameInvite } from '@/features/chats/util/invite'

// An invite that arrived before sign-in: a link tapped on a phone where LUNKO has no account yet,
// or opened while sign-in was on screen. Until now such an invite was lost. It waits on this phone
// only, in the secure store, never on a server, and the chat opens as soon as the person has signed
// in. It keeps as long as an invite code opens a chat at once.

const PENDING_KEY = 'chats.pending-invite'
/** The question «Were you invited?» after a fresh install is asked once (chats-feature-list.tsx). */
const ASKED_KEY = 'chats.invite-asked'

export const $pendingInvite = atom<Invite | null>(null)

interface Saved {
  v: 1
  at: number
  h: string
  i: string
  c: string
}

function readSaved(raw: string | null, now: number): Invite | null {
  if (!raw) return null
  try {
    const saved = JSON.parse(raw) as Partial<Saved>
    if (saved.v !== 1 || typeof saved.at !== 'number' || saved.at > now || now - saved.at >= INVITE_LIFETIME_MS)
      return null
    return inviteFromFields({ c: saved.c, h: saved.h, i: saved.i })
  } catch {
    return null
  }
}

/** Keeps an invite for after sign-in. */
export function rememberInvite(invite: Invite, now = Date.now()): void {
  $pendingInvite.set(invite)
  const saved: Saved = { at: now, c: invite.code, h: invite.handle, i: invite.inboxId, v: 1 }
  void SecureStore.setItemAsync(PENDING_KEY, JSON.stringify(saved)).catch(() => undefined)
}

let loaded: Promise<void> | null = null

/** Reads a waiting invite once at start-up; an expired one is dropped. */
export function loadPendingInvite(now = Date.now()): Promise<void> {
  loaded ??= SecureStore.getItemAsync(PENDING_KEY)
    .then((raw) => {
      const invite = readSaved(raw, now)
      if (invite) {
        if (!$pendingInvite.get()) $pendingInvite.set(invite)
      } else if (raw) {
        void SecureStore.deleteItemAsync(PENDING_KEY).catch(() => undefined)
      }
    })
    .catch(() => undefined)
  return loaded
}

/** The invite screen has the invite: it waits no longer. Another invite that came since stays. */
export function forgetPendingInvite(invite?: Invite): void {
  const current = $pendingInvite.get()
  if (invite && current && !sameInvite(current, invite)) return
  $pendingInvite.set(null)
  void SecureStore.deleteItemAsync(PENDING_KEY).catch(() => undefined)
}

/** Whether the question about an invite from the LUNKO page was already answered on this phone. */
export async function inviteQuestionAnswered(): Promise<boolean> {
  try {
    return (await SecureStore.getItemAsync(ASKED_KEY)) === '1'
  } catch {
    return true
  }
}

export function answerInviteQuestion(): void {
  void SecureStore.setItemAsync(ASKED_KEY, '1').catch(() => undefined)
}

/** Account deletion: nothing of an invite stays on the phone. */
export async function forgetInvitesOnDevice(): Promise<void> {
  $pendingInvite.set(null)
  loaded = null
  await SecureStore.deleteItemAsync(PENDING_KEY)
  await SecureStore.deleteItemAsync(ASKED_KEY)
}
