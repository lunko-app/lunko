// An invite to a one-to-one chat: a QR code or a link. It
// carries the inviter's @name, their messaging inbox and a code their phone made. The name in it is
// only a claim: the app shows a name after Lunko Edge confirms that this inbox belongs to it, never
// because a QR code or a link says so.
//
// The link people send is a web address, `https://lunko.app/i/<language>/#<name>.<inbox and code>`:
// any messenger makes it a tappable link with a preview card, Android opens LUNKO from it (App
// Links), and a phone without LUNKO lands on a page that offers to install it. Everything that
// opens the chat comes after `#`, which a browser never sends: our site, the preview robots and the
// network see only `/i/<language>/`. The language is the inviter's, so the card speaks it.
//
// The first message of a chat that starts from an invite is a hello: the @name of the person who
// scanned, and the code. The inviter's phone checks the code against its own codes (a scan is a
// request accepted at once) and asks Edge about the name the same way. A chat that starts from a
// search by exact @name says hello too, with a code no phone makes: it lands in Requests.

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

/**
 * The app's own address for an invite. The invite page on our site opens it when a link landed in a
 * browser on a phone that has LUNKO, and QR codes from earlier versions carry it.
 */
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

/** An invite in a scanned or opened link, or null. Only our own links count; nothing else is guessed. */
export function readInvite(raw: string): Invite | null {
  const text = raw.trim()
  if (text.toLowerCase().startsWith(INVITE_PREFIX)) {
    const fields = query(text.slice(INVITE_PREFIX.length))
    return inviteFromFields({ c: fields.get('c'), h: fields.get('h'), i: fields.get('i') })
  }
  return readWebInvite(text)
}

/** Our site: the invite page lives under `/i/`. */
export const INVITE_ORIGIN = 'https://lunko.app'

/**
 * The languages the invite page speaks: the inviter's language when it is one of them,
 * English otherwise.
 */
export const INVITE_PAGE_LANGUAGES = [
  'en',
  'uk',
  'ru',
  'pl',
  'lt',
  'lv',
  'et',
  'de',
  'fr',
  'es',
  'pt',
  'tr',
  'id',
  'vi',
] as const

/** The inbox (32 bytes) and the code (8 bytes) after the name: 54 characters of base64url. */
const PAYLOAD_BYTES = 40
const PAYLOAD_LENGTH = 54
const WEB_INVITE = /^https:\/\/(?:www\.)?lunko\.app\/i\/(?:[a-z]{2}\/)?#([^.#\s]+)\.([A-Za-z0-9_-]+)$/i
/** Where a link sits inside a longer text, such as a whole message copied from a messenger. */
const ANY_INVITE =
  /(https:\/\/(?:www\.)?lunko\.app\/i\/(?:[a-z]{2}\/)?#[^.#\s]+\.[A-Za-z0-9_-]+)|(lunko:\/\/chats\/invite\?[^\s]+)/i

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

function toBase64Url(bytes: Uint8Array): string {
  let text = ''
  for (let index = 0; index < bytes.length; index += 3) {
    const chunk = (bytes[index] << 16) | ((bytes[index + 1] ?? 0) << 8) | (bytes[index + 2] ?? 0)
    const chars = index + 2 < bytes.length ? 4 : index + 1 < bytes.length ? 3 : 2
    for (let shift = 18, count = 0; count < chars; shift -= 6, count += 1) text += BASE64URL[(chunk >> shift) & 63]
  }
  return text
}

function fromBase64Url(text: string): Uint8Array | null {
  const bytes: number[] = []
  let buffer = 0
  let bits = 0
  for (const char of text) {
    const value = BASE64URL.indexOf(char)
    if (value < 0) return null
    buffer = (buffer << 6) | value
    bits += 6
    if (bits >= 8) {
      bits -= 8
      bytes.push((buffer >> bits) & 0xff)
    }
    buffer &= (1 << bits) - 1
  }
  // Left-over bits must be zero, so that one invite has one spelling.
  if (buffer !== 0) return null
  return Uint8Array.from(bytes)
}

function hexBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  return bytes
}

function bytesHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The invite page's language for an app language. */
export function invitePageLanguage(language: string): (typeof INVITE_PAGE_LANGUAGES)[number] {
  const code = language.toLowerCase().split('-')[0]
  return INVITE_PAGE_LANGUAGES.find((known) => known === code) ?? 'en'
}

/** The link people send and the QR code shows: a web address that opens LUNKO or the page to install it. */
export function inviteUrl(invite: Invite, language: string): string {
  const payload = toBase64Url(hexBytes(invite.inboxId + invite.code))
  return `${INVITE_ORIGIN}/i/${invitePageLanguage(language)}/#${invite.handle}.${payload}`
}

function readWebInvite(text: string): Invite | null {
  const match = WEB_INVITE.exec(text)
  if (!match) return null
  const handle = handleOf(match[1])
  if (!handle || match[2].length !== PAYLOAD_LENGTH) return null
  const bytes = fromBase64Url(match[2])
  if (!bytes || bytes.length !== PAYLOAD_BYTES) return null
  const hex = bytesHex(bytes)
  return { code: hex.slice(64), handle, inboxId: hex.slice(0, 64) }
}

/** The first invite link inside a longer text, such as a message copied whole, or null. */
export function findInvite(text: string): Invite | null {
  const match = ANY_INVITE.exec(text)
  return match ? readInvite(match[0]) : null
}

/** The app's own route for an invite: the screen that checks the name and opens the chat. */
export function invitePath(invite: Invite): string {
  return `/chats/invite?h=${invite.handle}&i=${invite.inboxId}&c=${invite.code}`
}

/** Whether two invites are the same: the same name, inbox and code. */
export function sameInvite(a: Invite | null, b: Invite | null): boolean {
  return a !== null && b !== null && inviteKey(a) === inviteKey(b)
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

/**
 * The code of a hello from a search by exact @name. No invite has it (an invite's code is 8 random bytes)
 * and no phone keeps it as its own, so it never accepts a chat: the person found decides in Requests.
 */
export const FOUND_CODE = '0000000000000000'

/** Whether a message is the hello of a chat started by a search: it says nothing to a person. */
export function isFoundHello(text: string): boolean {
  return readHello(text)?.code === FOUND_CODE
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
/** How long a code of mine opens a chat at once (an invite has a term). */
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

/**
 * A number WhatsApp can open a chat with (`wa.me/<digits>`): written in full with its country code. A local
 * number says nothing about its country, so it gets no WhatsApp button.
 */
export function whatsAppNumber(phone: string): string | null {
  const trimmed = phone.trim()
  if (!trimmed.startsWith('+') && !trimmed.startsWith('00')) return null
  const digits = trimmed.replace(/\D/g, '').replace(/^00/, '')
  return digits.length >= 8 && digits.length <= 15 ? digits : null
}
