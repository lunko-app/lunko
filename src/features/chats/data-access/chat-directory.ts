import * as SecureStore from 'expo-secure-store'
import { atom } from 'nanostores'

import type { ChatSummary, MessagingSession, MessagingText } from '@/adapters/messaging/xmtp'
import { MIA_INBOX, MIA_INBOXES, XMTP_TEST_BOT } from '@/core/config'
import { $account, saveAccount } from '@/features/account/data-access/account-store'
import { checkInboxOf, EdgeBusyError } from '@/features/account/data-access/edge-account'
import { forgetSentNames, learnNames, shareMyName } from '@/features/chats/data-access/chat-names'
import { forgetFindable } from '@/features/chats/data-access/findable'
import { $pendingChatSend } from '@/features/chats/data-access/pending-chat-send'
import { forgetInvitesOnDevice } from '@/features/chats/data-access/pending-invite'
import { forgetOutbox } from '@/features/chats/data-access/outbox'
import { forgetShownTexts, prefetchShownTexts } from '@/features/chats/data-access/shown-chats'
import { newestFirstKey, withNewText } from '@/features/chats/util/chat-list-update'
import { type Contact, nameToCheck, needsCheck, pauseAfter, withCheck, withClaim } from '@/features/chats/util/contacts'
import { nameToShare, readName, withName } from '@/features/chats/util/display-name'
import {
  codeToShow,
  FOUND_CODE,
  type Invite,
  liveCodes,
  newInviteCode,
  isFoundHello,
  readHello,
  type SavedCode,
  scanMark,
  type ScanMark,
  scannedJustNow,
} from '@/features/chats/util/invite'
import { forgetTranslations } from '@/features/chats/util/translation-cache'
import { openSharedMessaging } from '@/features/messaging/data-access/shared-messaging'
import { formatError } from '@/features/wallet/util/format-error'

// The chats with people: the
// one-to-one chats of the messaging session, the names Lunko Edge confirmed for them and this
// phone's own invite codes. Everything here stays on the phone, in its secure store.

// ---------------------------------------------------------------- contacts

const CONTACTS_KEY = 'chats.contacts'

export const $contacts = atom<Record<string, Contact>>({})

let contactsLoaded: Promise<void> | null = null

export function loadContacts(): Promise<void> {
  contactsLoaded ??= SecureStore.getItemAsync(CONTACTS_KEY)
    .then((saved) => {
      const parsed = saved ? (JSON.parse(saved) as { contacts?: Contact[] }) : {}
      const contacts = (parsed.contacts ?? []).filter((contact) => /^[0-9a-f]{64}$/.test(contact.inboxId))
      $contacts.set(Object.fromEntries(contacts.map((contact) => [contact.inboxId, contact])))
    })
    .catch(() => undefined)
  return contactsLoaded
}

async function saveContact(contact: Contact): Promise<void> {
  const next = { ...$contacts.get(), [contact.inboxId]: contact }
  $contacts.set(next)
  await SecureStore.setItemAsync(CONTACTS_KEY, JSON.stringify({ contacts: Object.values(next), v: 1 }))
}

const asking = new Set<string>()
// Edge counts an account's checks (30 a minute, 300 a day). A check that settled nothing pauses
// every check for a while, so a look at the list never asks again at once.
let pausedUntil = 0

/**
 * Records the name an invite or a hello claims for `inboxId` and asks Lunko Edge whether it is that
 * inbox's. The app shows a name only after Edge said yes (`handle`), never the claim itself; until
 * then the chat says the name is not checked, and the check comes again by itself. A confirmed name
 * stays while a different claim for the same inbox waits for Edge.
 */
export async function confirmName(inboxId: string, claimed?: string): Promise<Contact | undefined> {
  await loadContacts()
  let contact = $contacts.get()[inboxId]
  if (claimed) {
    const next = withClaim(contact, inboxId, claimed)
    if (next !== contact) {
      contact = next
      await saveContact(next)
    }
  }
  const name = contact && nameToCheck(contact)
  if (!contact || !name || !needsCheck(contact, Date.now()) || asking.has(inboxId)) return contact
  if (Date.now() < pausedUntil) return contact
  asking.add(inboxId)
  try {
    const answer = await checkInboxOf(name, inboxId)
    if (answer === 'unsupported') pausedUntil = Date.now() + pauseAfter('unsupported')
    // Another claim may have come while Edge answered: the answer meets the contact as it is now.
    const current = $contacts.get()[inboxId] ?? contact
    const next = withCheck(current, name, answer, Date.now())
    if (next !== current) await saveContact(next)
    return next
  } catch (error) {
    console.warn('[contacts] name not checked:', formatError(error))
    pausedUntil =
      Date.now() + (error instanceof EdgeBusyError ? pauseAfter('busy', error.retryAfterSeconds) : pauseAfter('failed'))
    return contact
  } finally {
    asking.delete(inboxId)
  }
}

/**
 * A person found by exact @name. Edge answers a search with an inbox only when the name is bound to it,
 * so the name is confirmed at once, as Edge's yes to a check would confirm it.
 */
export async function rememberFound(inboxId: string, handle: string): Promise<void> {
  await loadContacts()
  const before = $contacts.get()[inboxId]
  const found = withCheck(withClaim(before, inboxId, handle), handle, 'bound', Date.now())
  if (found !== before) await saveContact(found)
}

/**
 * Keeps the name a person sent in a chat. It is shown only beside the @name Edge confirmed;
 * an older name message than the one kept changes nothing.
 */
export async function noteName(inboxId: string, name: string, at: number): Promise<void> {
  await loadContacts()
  const contact = $contacts.get()[inboxId]
  const next = withName(contact, inboxId, name, at)
  if (next !== contact) await saveContact(next)
}

// ---------------------------------------------------------------- my name in my chats

/** Chats whose newest name message was read in this run: one look at the phone's copy each. */
const namesRead = new Set<string>()

/**
 * My new name for friends: kept on this phone, then sent at once to every chat I accepted.
 * Saving never waits on the network: a chat the name could not reach now gets it at the next refresh.
 */
export async function saveMyName(name: string): Promise<void> {
  const account = $account.get()
  if (account.status !== 'ready') return
  await saveAccount({ ...account.profile, displayName: name })
  try {
    const session = await openSharedMessaging()
    const saved = $account.get()
    const chats = await session.chats(true)
    await shareMyName(session, chats, saved.status === 'ready' ? nameToShare(saved.profile) : undefined, isBot)
  } catch (error) {
    console.warn('[chats] new name not sent yet:', formatError(error))
  }
}

// ---------------------------------------------------------------- my invite codes

const CODES_KEY = 'chats.invite-codes'

async function savedCodes(): Promise<SavedCode[]> {
  try {
    const saved = await SecureStore.getItemAsync(CODES_KEY)
    const codes = saved ? (JSON.parse(saved) as SavedCode[]) : []
    return Array.isArray(codes)
      ? codes.filter((entry) => typeof entry.code === 'string' && Number.isFinite(entry.at))
      : []
  } catch {
    return []
  }
}

/** The code for my QR code and link today; codes of the past week keep working. */
export async function myInviteCode(): Promise<string> {
  const now = Date.now()
  const codes = await savedCodes()
  const shown = codeToShow(codes, now)
  if (shown) return shown
  const code = newInviteCode((bytes) => {
    crypto.getRandomValues(bytes as Uint8Array<ArrayBuffer>)
    return bytes
  })
  await SecureStore.setItemAsync(CODES_KEY, JSON.stringify([{ at: now, code }, ...liveCodes(codes, now)]))
  return code
}

async function isMyInviteCode(code: string): Promise<boolean> {
  // A search's hello is no invite: the person found decides.
  if (code === FOUND_CODE) return false
  return liveCodes(await savedCodes(), Date.now()).some((entry) => entry.code === code)
}

// ---------------------------------------------------------------- invites scanned here

/** The invite LUNKO's own scanner read last. A link from another app never sets it. */
let scanned: ScanMark | null = null

/** The scanner calls this before it opens an invite: pointing LUNKO's camera at a QR code is intent. */
export function noteScannedInvite(invite: Invite): void {
  scanned = scanMark(invite, Date.now())
}

/** Whether LUNKO's own scanner read this invite just now, rather than a link from another app. */
export function wasScanned(invite: Invite): boolean {
  return scannedJustNow(scanned, invite, Date.now())
}

// ---------------------------------------------------------------- the list

export type ChatListState =
  { status: 'loading' } | { status: 'ready'; chats: ChatSummary[]; requests: ChatSummary[] } | { status: 'failed' }

export const $chatList = atom<ChatListState>({ status: 'loading' })

/** Bot chats have their own rows: Mia says she is a demo bot on our server. */
const BOTS = new Set([MIA_INBOX, XMTP_TEST_BOT].filter((inbox): inbox is string => Boolean(inbox)))

/** The inboxes a chat names "Mia" with the "Demo bot" tag, whatever a contact says. */
export const MIA_CHATS: ReadonlySet<string> = MIA_INBOXES

/** A bot is our server: it never gets my name. */
function isBot(inboxId: string): boolean {
  return BOTS.has(inboxId) || MIA_CHATS.has(inboxId)
}

/** Requests already looked at in this run, so a refresh does not read them again. */
const looked = new Set<string>()

/**
 * A request whose hello carries one of my codes came from my own QR code or link: the scan was the
 * acceptance. Any hello's name goes to Edge for a check.
 */
async function acceptInvited(session: MessagingSession, chat: ChatSummary, local: boolean): Promise<ChatSummary> {
  if (looked.has(chat.peerInboxId)) return chat
  const theirs = (await session.history(chat.peerInboxId, 20, local)).filter((text) => !text.fromMe)
  // A chat can arrive before its first message does: look again on the next refresh.
  if (theirs.length === 0) return chat
  looked.add(chat.peerInboxId)
  const hello = theirs.map((text) => readHello(text.text)).find((found) => found !== null)
  if (!hello) return chat
  void confirmName(chat.peerInboxId, hello.handle)
  if (!(await isMyInviteCode(hello.code))) return chat
  await session.setConsent(chat.peerInboxId, 'allowed')
  return { ...chat, consent: 'allowed' }
}

/** A name message, or the hello of a chat started by a search: neither says anything in a list. */
function saysNothing(text: string): boolean {
  return readName(text) !== null || isFoundHello(text)
}

/** A chat whose newest text says nothing in a list shows the text before it. */
async function withShownLast(session: MessagingSession, chat: ChatSummary): Promise<ChatSummary> {
  if (!chat.last || !saysNothing(chat.last.text)) return chat
  const texts = await session.history(chat.peerInboxId, 10, true).catch(() => [])
  const shown = texts
    .filter((text) => !saysNothing(text.text))
    .sort((a, b) => b.sentAt.getTime() - a.sentAt.getTime())[0]
  return { ...chat, last: shown ?? null }
}

async function showChats(session: MessagingSession, local: boolean): Promise<ChatSummary[]> {
  const people = (await session.chats(local)).filter((chat) => !BOTS.has(chat.peerInboxId))
  const chats = await Promise.all(
    people.map(async (chat) =>
      withShownLast(session, chat.consent === 'unknown' ? await acceptInvited(session, chat, local) : chat),
    ),
  )
  // Newest first by what the list shows: a name message never moves a chat up.
  chats.sort((a, b) => newestFirstKey(b) - newestFirstKey(a))
  $chatList.set({
    chats: chats.filter((chat) => chat.consent === 'allowed'),
    requests: chats.filter((chat) => chat.consent === 'unknown'),
    status: 'ready',
  })
  return chats
}

/**
 * A text from the live stream updates the one chat it belongs to, with no read of the network or of the
 * other chats. False when the list cannot place it by itself (a new chat, a request): then the chats need
 * a full read.
 */
export function applyNewText(text: MessagingText): boolean {
  const list = $chatList.get()
  if (list.status !== 'ready') return false
  const next = withNewText(list, text)
  if (next === null) return false
  if (next !== list) $chatList.set({ chats: next.chats, requests: next.requests, status: 'ready' })
  // A full read that runs now read the chats before this text and would put the row back as it was:
  // one more read follows it.
  if (refreshing) again = true
  return true
}

/** How many chats of the list, from the top, have their texts read into memory at a start. */
const PREFETCH_CHATS = 8

/** Mia first, as the list shows her first, then the people at the top of the list. */
function chatsToPrefetch(chats: readonly ChatSummary[]): string[] {
  const people = chats.filter((chat) => chat.consent === 'allowed').map((chat) => chat.peerInboxId)
  return [...(MIA_INBOX ? [MIA_INBOX] : []), ...people].slice(0, PREFETCH_CHATS + 1)
}

let refreshing: Promise<void> | null = null
let again = false

/** Reads the chats from the messaging session again. Calls that come while one runs share one more run. */
export function refreshChats(): Promise<void> {
  if (refreshing) {
    again = true
    return refreshing
  }
  refreshing = (async () => {
    try {
      // The names this phone keeps are read while the session opens.
      const [session] = await Promise.all([openSharedMessaging(), loadContacts()])
      // The phone's copy shows at once; the list then follows what the server has (without a
      // network that sync waits a long time).
      if ($chatList.get().status !== 'ready') {
        const kept = await showChats(session, true)
        // The chats at the top of the list open with their texts already in memory.
        void prefetchShownTexts(chatsToPrefetch(kept), (peer) => session.history(peer, 50, true))
      }
      const chats = await showChats(session, false)
      // Names are checked after the list shows, one after another, so a pause stops the rest; a
      // confirmed name appears in place. Then my name goes to the chats I accepted, and theirs is
      // read from each chat once.
      void (async () => {
        for (const chat of chats) await confirmName(chat.peerInboxId)
        const account = $account.get()
        await shareMyName(session, chats, account.status === 'ready' ? nameToShare(account.profile) : undefined, isBot)
        await learnNames(session, chats, isBot, namesRead, noteName)
      })().catch((error: unknown) => console.warn('[chats] names not done:', formatError(error)))
    } catch (error) {
      console.warn('[chats] list not read:', formatError(error))
      if ($chatList.get().status === 'loading') $chatList.set({ status: 'failed' })
    }
  })().finally(() => {
    refreshing = null
    if (again) {
      again = false
      void refreshChats()
    }
  })
  return refreshing
}

/**
 * After "Accept" or "Delete" of a request: resolves once the choice is taken. An accepted chat also waits
 * for the list, so it opens as an accepted chat; a deleted one closes at once, and the list follows.
 */
export async function decideRequest(peerInboxId: string, accept: boolean): Promise<void> {
  const session = await openSharedMessaging()
  await session.setConsent(peerInboxId, accept ? 'allowed' : 'denied')
  const listed = refreshChats()
  if (accept) await listed
}

// ---------------------------------------------------------------- blocked people

export type BlockedState = { status: 'loading' } | { status: 'ready'; people: string[] } | { status: 'failed' }

/** The people blocked on this account (their inbox IDs); the screen shows their confirmed names. */
export const $blocked = atom<BlockedState>({ status: 'loading' })

/** Reads the blocked people from the messaging session. */
export async function refreshBlocked(): Promise<void> {
  try {
    const session = await openSharedMessaging()
    await loadContacts()
    $blocked.set({ people: await session.blocked(), status: 'ready' })
  } catch (error) {
    console.warn('[chats] blocked people not read:', formatError(error))
    if ($blocked.get().status === 'loading') $blocked.set({ status: 'failed' })
  }
}

/**
 * Blocks a person: their chat leaves the list, their texts and any new chat from
 * them stay hidden on this account and its other phones. They are not told.
 */
export async function blockPerson(peerInboxId: string): Promise<void> {
  const session = await openSharedMessaging()
  await session.block(peerInboxId)
  await Promise.all([refreshChats(), refreshBlocked()])
}

/** Lets a blocked person back: the chat returns among the chats. */
export async function unblockPerson(peerInboxId: string): Promise<void> {
  const session = await openSharedMessaging()
  await session.unblock(peerInboxId)
  await Promise.all([refreshChats(), refreshBlocked()])
}

/** Account deletion: the contacts, invite codes and translations this phone keeps go, and the lists start empty. */
export async function forgetChatsOnDevice(): Promise<void> {
  // What memory holds goes first: a step below that fails must not leave the texts of this account
  // for the next one in the same run of the app.
  forgetOutbox()
  forgetShownTexts()
  forgetTranslations()
  contactsLoaded = null
  looked.clear()
  namesRead.clear()
  scanned = null
  $pendingChatSend.set(null)
  forgetFindable()
  $contacts.set({})
  $chatList.set({ status: 'loading' })
  $blocked.set({ status: 'loading' })
  await SecureStore.deleteItemAsync(CONTACTS_KEY)
  await SecureStore.deleteItemAsync(CODES_KEY)
  await forgetSentNames()
  await forgetInvitesOnDevice()
}
