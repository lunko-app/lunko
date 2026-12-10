import type { Contact } from '@/features/chats/util/contacts'

// The name a person chose for friends (C-135, T-216). It travels only inside a chat, end-to-end
// encrypted, as a hidden service message (`lunko://name?n=…`) that the sender's phone sends to every
// chat the person accepted, and again when the name changes; no server keeps it. A chat shows the
// name in place of the @name, but only for a contact whose @name Lunko Edge confirmed: the name is
// what the person says about themselves, the @name is what Edge vouches for. Where it matters who
// this is (the person card, the question before a chat, the review of a payment), the @name stays
// as a quiet second line.

const NAME_PREFIX = 'lunko://name?'
const NAME_MAX_LENGTH = 40
/** Names nobody else may wear in a chat: the demo bot's and the app's own. */
const RESERVED = new Set(['mia', 'lunko'])
/** Mia, the demo bot: her chat always says who she is (H-03), whatever her inbox sends. */
export const MIA_NAME = 'Mia'

/**
 * A name as a chat may show it: no control or direction marks (a right-to-left override could turn
 * the name around), single spaces, at most 40 characters. The joiner inside an emoji stays.
 */
export function cleanName(value: string): string {
  const visible = value
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\p{Cf}/gu, (mark) => (mark === '‍' ? mark : ''))
    .replace(/\s+/g, ' ')
    .trim()
  return Array.from(visible).slice(0, NAME_MAX_LENGTH).join('').trim()
}

/** The service message that tells a chat my name. */
export function nameLink(name: string): string {
  return `${NAME_PREFIX}n=${encodeURIComponent(cleanName(name))}`
}

/** The name a service message carries, cleaned; an empty one means "no name". Null for any other text. */
export function readName(raw: string): string | null {
  const text = raw.trim()
  if (!text.startsWith(NAME_PREFIX)) return null
  const fields = text.slice(NAME_PREFIX.length).split('&')
  if (fields.length !== 1 || !fields[0].startsWith('n=')) return null
  try {
    return cleanName(decodeURIComponent(fields[0].slice(2)))
  } catch {
    return null
  }
}

/** The texts a chat shows: a name message is never a bubble, a preview, a label or a report line. */
export function visibleTexts<T extends { text: string }>(texts: T[]): T[] {
  return texts.filter((text) => readName(text.text) === null)
}

/**
 * The contact after a name message. A later message wins; one that comes out of order changes
 * nothing, so an old copy of the chat never brings back an old name.
 */
export function withName(contact: Contact | undefined, inboxId: string, name: string, at: number): Contact {
  if (contact?.nameAt !== undefined && at <= contact.nameAt) return contact
  return { ...(contact ?? { inboxId }), name, nameAt: at }
}

/** The person's own name for friends, when it is not just the @name. */
function ownName(name: string | undefined, handle: string): string | undefined {
  const clean = cleanName(name ?? '')
  // Sign-in saves the @name itself when the person left the name empty: that is no name.
  if (!clean || clean === handle) return undefined
  return clean
}

/** The name a chat may show for a contact: only beside an @name Edge confirmed, never a reserved one. */
export function shownName(contact: Contact | undefined): string | undefined {
  if (!contact?.handle) return undefined
  const name = ownName(contact.name, contact.handle)
  return name && !RESERVED.has(name.toLowerCase()) ? name : undefined
}

export interface PeerView {
  /** What the list, the chat header and every other line call the person. */
  title: string
  /** The @name under the title where it matters who this is; unset when the title is the @name. */
  handleLine?: string
  /** Mia, the demo bot: her chat carries the "Demo bot" tag. */
  bot: boolean
  /** Edge confirmed the @name of this chat: until then the person is a new contact. */
  checked: boolean
  /** The text the avatar takes its letters from, and its colour seed. */
  avatar: string
  seed: string
}

/**
 * How the app names the other person of a chat: Mia by her constant, a confirmed contact by their
 * name (or the @name without one), anyone else as a new contact until Edge confirms the @name. A
 * request from a stranger shows the @name only: a name they chose ("Mom") says nothing until the
 * chat is accepted.
 */
export function peerView(
  inboxId: string,
  contact: Contact | undefined,
  newContact: string,
  bots: ReadonlySet<string>,
  request = false,
): PeerView {
  if (bots.has(inboxId)) return { avatar: MIA_NAME, bot: true, checked: false, seed: 'mia', title: MIA_NAME }
  const handle = contact?.handle
  if (!handle) return { avatar: '?', bot: false, checked: false, seed: inboxId, title: newContact }
  const name = request ? undefined : shownName(contact)
  return name
    ? { avatar: name, bot: false, checked: true, handleLine: `@${handle}`, seed: handle, title: name }
    : { avatar: handle, bot: false, checked: true, seed: handle, title: `@${handle}` }
}

/** How friends see me: my name, or my @name when I have none (the Menu card, the question before a chat). */
export function selfView(profile: { displayName: string; handle: string }): { title: string; handleLine?: string } {
  const name = ownName(profile.displayName, profile.handle)
  return name ? { handleLine: `@${profile.handle}`, title: name } : { title: `@${profile.handle}` }
}

/** The name my phone sends to my chats, or nothing while I have only the @name. */
export function nameToShare(profile: { displayName: string; handle: string }): string | undefined {
  return ownName(profile.displayName, profile.handle)
}
