import type { InboxCheck } from '@/features/account/data-access/edge-account'

// The people this phone chats with, kept on the phone only. A name is shown only once Lunko Edge
// confirmed that the inbox is that name's; the name an invite or a first message claims is kept
// only to ask Edge, never shown (SOCIAL «Запити на листування», IDENTITY).

const DAY_MS = 24 * 60 * 60 * 1000

export interface Contact {
  inboxId: string
  /** The @name Edge confirmed for this inbox, without the @. The only name the app shows. */
  handle?: string
  /** The @name an invite or a hello claims. Never shown; Edge is asked about it. */
  claimed?: string
  /**
   * A different @name a later invite or hello claims for an inbox whose name Edge already confirmed.
   * Never shown: the confirmed name stays until Edge says this one is the inbox's.
   */
  pending?: string
  /** When Edge last answered about the claimed name, in ms. */
  checkedAt?: number
  /** Edge said the claimed name is not this inbox's: the invite or the hello did not tell the truth. */
  refused?: boolean
  /**
   * The name the person chose for friends, from their newest name message in the chat (T-216). Shown
   * only beside a confirmed `handle`; never sent anywhere.
   */
  name?: string
  /** When that name message was sent, in ms: an older one never replaces it. */
  nameAt?: number
}

/**
 * A contact after a new claim. A confirmed name stays until Edge confirms a different one, so a
 * link that pairs a friend's inbox with another name cannot take the friend's name away; a contact
 * without a confirmed name takes the new claim.
 */
export function withClaim(contact: Contact | undefined, inboxId: string, claimed: string): Contact {
  if (contact?.handle) {
    if (claimed === contact.handle || claimed === contact.pending) return contact
    return { ...contact, pending: claimed }
  }
  if (contact?.claimed === claimed) return contact
  // A new claim is asked about afresh; the name the person sent in the chat stays theirs.
  const fresh: Contact = { claimed, inboxId }
  if (contact?.name !== undefined) Object.assign(fresh, { name: contact.name, nameAt: contact.nameAt })
  return fresh
}

/** The name to ask Edge about: a new claim against a confirmed name first. */
export function nameToCheck(contact: Contact): string | undefined {
  return contact.pending ?? contact.claimed
}

/** Whether to ask Edge now: a new claim waits, or the name was never asked about, or a day ago. */
export function needsCheck(contact: Contact, now: number): boolean {
  if (contact.pending) return true
  if (!contact.claimed) return false
  return contact.checkedAt === undefined || now - contact.checkedAt > DAY_MS
}

/** What the phone knows about `claimed` as this contact's name, after `withClaim` and a check. */
export function claimState(contact: Contact | undefined, claimed: string): 'confirmed' | 'refused' | 'unchecked' {
  if (!contact) return 'unchecked'
  if (contact.handle === claimed) return 'confirmed'
  if (contact.pending === claimed) return 'unchecked'
  if (contact.claimed === claimed) return contact.refused ? 'refused' : 'unchecked'
  // A claim against a confirmed name that is gone: Edge said it is not this inbox's.
  return contact.handle ? 'refused' : 'unchecked'
}

/**
 * How long name checks wait after one that settled nothing: an Edge without the check yet, Edge's
 * own wait when an account asked too often (a minute if it named none), or no answer at all.
 */
export function pauseAfter(outcome: 'busy' | 'failed' | 'unsupported', retryAfterSeconds?: number | null): number {
  switch (outcome) {
    case 'busy':
      return (retryAfterSeconds && retryAfterSeconds > 0 ? retryAfterSeconds : 60) * 1000
    case 'failed':
      return 60_000
    case 'unsupported':
      return 10 * 60_000
  }
}

/**
 * The contact after Edge's answer about `name`. "Cannot tell yet" changes nothing, so a later look
 * asks again, and neither does an answer about a name the contact no longer asks about. A new claim
 * Edge refuses is dropped and the confirmed name stays.
 */
export function withCheck(contact: Contact, name: string, answer: InboxCheck, now: number): Contact {
  if (answer === 'unsupported' || name !== nameToCheck(contact)) return contact
  if (contact.pending) {
    return answer === 'bound'
      ? { ...contact, checkedAt: now, claimed: name, handle: name, pending: undefined, refused: false }
      : { ...contact, pending: undefined }
  }
  return answer === 'bound'
    ? { ...contact, checkedAt: now, handle: name, refused: false }
    : { ...contact, checkedAt: now, handle: undefined, refused: true }
}
