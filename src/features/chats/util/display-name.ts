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
/**
 * Signs that look like Latin letters, folded back to them: "LUNK0", "Lunkо" with a Cyrillic о or
 * "Міа" in Cyrillic still read as LUNKO and Mia.
 */
const LOOKALIKES: Record<string, string> = {
  '!': 'i',
  '0': 'o',
  '1': 'l',
  '|': 'l',
  а: 'a',
  е: 'e',
  и: 'u',
  і: 'i',
  ї: 'i',
  ј: 'j',
  к: 'k',
  м: 'm',
  н: 'h',
  о: 'o',
  п: 'n',
  р: 'p',
  с: 'c',
  т: 't',
  у: 'y',
  х: 'x',
  ѕ: 's',
  ӏ: 'l',
  α: 'a',
  ι: 'i',
  κ: 'k',
  μ: 'm',
  ν: 'v',
  ο: 'o',
  υ: 'u',
}
/** Cyrillic as it sounds, so "Лунко" reads as LUNKO and "Мія" as Mia. */
const SOUNDS: Record<string, string> = {
  а: 'a',
  б: 'b',
  в: 'v',
  г: 'g',
  ґ: 'g',
  д: 'd',
  е: 'e',
  є: 'ie',
  ж: 'zh',
  з: 'z',
  и: 'i',
  й: 'i',
  і: 'i',
  ї: 'i',
  к: 'k',
  л: 'l',
  м: 'm',
  н: 'n',
  о: 'o',
  п: 'p',
  р: 'r',
  с: 's',
  т: 't',
  у: 'u',
  ф: 'f',
  х: 'h',
  ц: 'c',
  ч: 'ch',
  ш: 'sh',
  щ: 'sh',
  ы: 'y',
  э: 'e',
  ю: 'iu',
  я: 'ia',
}
/** Names of ours, folded: Mia, the demo bot, by herself or with her tag. */
const OURS = new Set(['mia', 'miia', 'miabot', 'miademo', 'demobot'])

/** A name folded for comparison: lower case, accents and the given signs folded, letters only. */
function folded(name: string, signs: Record<string, string>): string {
  return Array.from(name.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, ''))
    .map((sign) => signs[sign] ?? sign)
    .filter((sign) => /\p{L}/u.test(sign))
    .join('')
}

/**
 * A name that passes for us: anything with LUNKO in it ("LUNKO Support", "Lunko Team", "LUNK0",
 * "Лунко") or Mia herself ("Mia 🤖", "Мія"), read both as it looks and as it sounds. In a messenger
 * with money that is the first trick of a scammer, so such a name is never shown; the @name stands
 * in its place.
 */
export function passesForUs(name: string): boolean {
  // NFKD splits "й" and "ї"; the sounds are read before that, the looks after.
  const sounds = folded(
    name
      .normalize('NFC')
      .toLowerCase()
      .replace(/./gu, (sign) => SOUNDS[sign] ?? sign),
    LOOKALIKES,
  )
  const looks = folded(name, LOOKALIKES)
  return [sounds, looks].some((letters) => letters.includes('lunko') || OURS.has(letters))
}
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
  if (!clean || clean === handle || passesForUs(clean)) return undefined
  return clean
}

/** The name a chat may show for a contact: only beside an @name Edge confirmed, never one of ours. */
export function shownName(contact: Contact | undefined): string | undefined {
  if (!contact?.handle) return undefined
  return ownName(contact.name, contact.handle)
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

/**
 * The name a money card in a chat puts inside its sentence ("Wallet address from …", "Share your
 * address with …"): the confirmed @name, as before names came. A name the person chose would need a
 * grammatical case in many languages ("від Олени", "z Oleną"); the @name never does, and money is
 * where the @name matters (C-135). Without a confirmed @name, the chat's own title.
 */
export function moneyName(peerHandle: string | undefined, peerName: string): string {
  return peerHandle ? `@${peerHandle}` : peerName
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
