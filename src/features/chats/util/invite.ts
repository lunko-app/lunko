// An invite to a one-to-one chat (SOCIAL «Як знайти людину без номера»): a QR code on the Menu
// screen or a link. It carries the inviter's @name, their messaging inbox and a code their phone
// made. The name in it is only a claim: the app shows a name after Lunko Edge confirms that this
// inbox belongs to it, never because a QR code says so.
//
// The first message of a chat that starts from an invite is a hello: the @name of the person who
// scanned, and the code. The inviter's phone checks the code against its own codes (a scan is a
// request accepted at once) and asks Edge about the name the same way.

import { HANDLE_PATTERN } from '@/features/account/util/handle'

export const INBOX_ID = /^[0-9a-f]{64}$/
export const INVITE_CODE = /^[0-9a-f]{16}$/

export interface Invite {
  /** The @name the invite claims, without the @. Shown only after Edge confirms it. */
  handle: string
  inboxId: string
  code: string
}

export interface Hello {
  handle: string
  code: string
}

/** The route an invite link opens; the system camera opens it too. */
const INVITE_PREFIX = 'lunko://chats/invite?'
const HELLO_PREFIX = 'lunko://hello?'

function query(text: string): Map<string, string> {
  const values = new Map<string, string>()
  for (const pair of text.split('&')) {
    const [key, value = ''] = pair.split('=')
    if (key && !values.has(key)) values.set(key, value)
  }
  return values
}

/** A value checked against its pattern, or null. Handles may arrive in capitals or with an @. */
function handleOf(value: string | undefined): string | null {
  const handle = (value ?? '').replace(/^(@|%40)/, '').toLowerCase()
  return HANDLE_PATTERN.test(handle) ? handle : null
}

export function inviteLink(invite: Invite): string {
  return `${INVITE_PREFIX}h=${invite.handle}&i=${invite.inboxId}&c=${invite.code}`
}

/** Reads the fields of an invite whether they came as a link, a scanned QR code or route parameters. */
export function inviteFromFields(fields: {
  h?: string | string[]
  i?: string | string[]
  c?: string | string[]
}): Invite | null {
  const pick = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value)
  const handle = handleOf(pick(fields.h))
  const inboxId = (pick(fields.i) ?? '').toLowerCase()
  const code = (pick(fields.c) ?? '').toLowerCase()
  if (!handle || !INBOX_ID.test(inboxId) || !INVITE_CODE.test(code)) return null
  return { code, handle, inboxId }
}

/** An invite in a scanned or pasted text, or null. Only our own link counts; nothing else is guessed. */
export function readInvite(raw: string): Invite | null {
  const text = raw.trim()
  if (!text.toLowerCase().startsWith(INVITE_PREFIX)) return null
  const fields = query(text.slice(INVITE_PREFIX.length))
  return inviteFromFields({ c: fields.get('c'), h: fields.get('h'), i: fields.get('i') })
}

/** A scan with LUNKO's own camera, kept for the invite screen it opens. A link from another app has none. */
export interface ScanMark {
  key: string
  /** When the scanner read the invite, in ms. */
  at: number
}

/** How long a scan counts as the person's own intent for the invite it read. */
const SCAN_COUNTS_MS = 60_000

function inviteKey(invite: Invite): string {
  return [invite.handle, invite.inboxId, invite.code].join('|')
}

export function scanMark(invite: Invite, now: number): ScanMark {
  return { at: now, key: inviteKey(invite) }
}

/** Whether LUNKO's own scanner read this very invite just now. */
export function scannedJustNow(mark: ScanMark | null, invite: Invite, now: number): boolean {
  return mark !== null && mark.key === inviteKey(invite) && now >= mark.at && now - mark.at < SCAN_COUNTS_MS
}

export function helloLink(hello: Hello): string {
  return `${HELLO_PREFIX}h=${hello.handle}&c=${hello.code}`
}

export function readHello(raw: string): Hello | null {
  const text = raw.trim()
  if (!text.startsWith(HELLO_PREFIX)) return null
  const fields = query(text.slice(HELLO_PREFIX.length))
  const handle = handleOf(fields.get('h'))
  const code = (fields.get('c') ?? '').toLowerCase()
  if (!handle || !INVITE_CODE.test(code) || fields.size !== 2) return null
  return { code, handle }
}

/** A new invite code: 8 random bytes as 16 hexadecimal characters. */
export function newInviteCode(random: (bytes: Uint8Array) => Uint8Array): string {
  return Array.from(random(new Uint8Array(8)), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

const DAY_MS = 24 * 60 * 60 * 1000
/** How long a code of mine opens a chat at once (SOCIAL: an invite has a term). */
export const INVITE_LIFETIME_MS = 7 * DAY_MS
/** A QR code shown today keeps working for the whole term: the code changes once a day at most. */
const NEW_CODE_AFTER_MS = DAY_MS

export interface SavedCode {
  code: string
  /** When the code was made, in ms. */
  at: number
}

/** The codes that still open a chat at once, newest first. */
export function liveCodes(saved: SavedCode[], now: number): SavedCode[] {
  return saved.filter((entry) => entry.at <= now && now - entry.at < INVITE_LIFETIME_MS).sort((a, b) => b.at - a.at)
}

/** The code to show now, or null when a new one is due. */
export function codeToShow(saved: SavedCode[], now: number): string | null {
  const newest = liveCodes(saved, now)[0]
  return newest && now - newest.at < NEW_CODE_AFTER_MS ? newest.code : null
}
