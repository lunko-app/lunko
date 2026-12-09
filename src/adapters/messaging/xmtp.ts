// The only module that talks to the XMTP SDK. Screens use the session it returns, so the
// messaging protocol can change without touching them.
//
// Keys stay on the phone: the identity key (secp256k1) and the 32-byte database key live
// in the secure store, and the SDK keeps its database encrypted (SQLCipher) with that key.
// The server stores and delivers encrypted envelopes only.
//
// Blocking (SOCIAL «Блок, скарга, видалення облікового запису») is XMTP consent: the person's inbox
// and the chat with them are denied on this account, synced to its other phones. Consent does not stop
// anyone from sending, so this module hides a blocked person's chat, texts and new chats itself.

import {
  Client,
  type ClientOptions,
  type Credential,
  generateInboxId,
  LocalSigningKey,
  type Message,
} from '@xmtp/react-native-sdk'
import { Directory } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'

const IDENTITY_KEY = 'messaging.identity-key'
const DATABASE_KEY = 'messaging.database-key'
/** The SDK's folder of databases on the phone (`<files>/xmtp_db/<deployment>/<inbox>/xmtp.db3`). */
const DATABASE_ROOT = 'xmtp_db'

/**
 * Removes the SDK's folder of databases. Deleting the database leaves its folders, and a folder is
 * named after the inbox: after an erase nothing on the phone may still name it.
 */
function removeDatabaseFolder(databasePath: string | undefined) {
  if (!databasePath) return
  const parts = databasePath.replace(/^file:\/\//, '').split('/')
  const root = parts.lastIndexOf(DATABASE_ROOT)
  if (root < 1) return
  const folder = new Directory(`file://${parts.slice(0, root + 1).join('/')}`)
  if (folder.exists) folder.delete()
}

export interface MessagingText {
  id: string
  /** The conversation the text belongs to; a report names it beside the message ids, nothing shows it. */
  conversationId: string
  text: string
  senderInboxId: string
  /** The other person of the one-to-one chat this text belongs to; null in a group. */
  peerInboxId: string | null
  fromMe: boolean
  sentAt: Date
}

/** XMTP consent: a chat the person accepted, one nobody decided on yet (a request), or one they hid. */
export type ChatConsent = 'allowed' | 'unknown' | 'denied'

export interface ChatSummary {
  peerInboxId: string
  consent: ChatConsent
  /** The newest text of the chat, when it has one. */
  last: MessagingText | null
  /** When the chat started on this phone. */
  createdAt: Date
}

export interface MessagingToken {
  token: string
  /** ISO 8601 time at which the token stops working. */
  expiresAt: string
}

export interface MessagingOptions {
  serverUrl: string
  /** A short-lived access token for the messaging server, issued by Lunko Edge. */
  getToken(): Promise<MessagingToken>
  onText(message: MessagingText): void
  onError(error: unknown): void
}

export interface MessagingSession {
  readonly inboxId: string
  /** Opens (or reuses) the direct conversation with `peerInboxId`, sends `text` and returns its id. */
  sendText(peerInboxId: string, text: string): Promise<string>
  /**
   * The latest texts of the direct conversation with `peerInboxId`, oldest first, after a sync;
   * with `local`, at once from the phone's copy (without a network a sync waits a long time).
   */
  history(peerInboxId: string, limit?: number, local?: boolean): Promise<MessagingText[]>
  /** One-to-one chats with their newest text, newest first, after a sync; with `local`, from the phone's copy. */
  chats(local?: boolean): Promise<ChatSummary[]>
  /** The consent of the chat with `peerInboxId`; `unknown` when there is no chat yet. */
  consentOf(peerInboxId: string): Promise<ChatConsent>
  /** Accepts (`allowed`) or hides (`denied`) the chat with `peerInboxId` (SOCIAL «Запити на листування»). */
  setConsent(peerInboxId: string, consent: Exclude<ChatConsent, 'unknown'>): Promise<void>
  /** Signs `text` with the messaging identity key (EIP-191), so Lunko Edge can link the @name to this inbox. */
  signWithIdentity(text: string): Promise<Uint8Array>
  /** Blocks the person: their chat, their texts and any new chat from them are hidden on this account. */
  block(peerInboxId: string): Promise<void>
  /** Lets the blocked person back: the chat returns among the chats. */
  unblock(peerInboxId: string): Promise<void>
  isBlocked(peerInboxId: string): Promise<boolean>
  /** The people blocked on this account, from the chats this phone keeps. */
  blocked(): Promise<string[]>
  /** Every person this phone has a chat with, blocked or not; account deletion wipes what it keeps about them. */
  allPeers(): Promise<string[]>
  /**
   * Account deletion: this phone leaves the inbox (when the network allows), its encrypted database is
   * deleted and the identity and database keys are wiped. The session is closed afterwards.
   */
  erase(): Promise<void>
  disconnect(): Promise<void>
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

async function loadOrCreateSigner(): Promise<LocalSigningKey> {
  const saved = await SecureStore.getItemAsync(IDENTITY_KEY)
  if (saved) return LocalSigningKey.fromHex(saved)
  const signer = await Client.generateKeys()
  await SecureStore.setItemAsync(IDENTITY_KEY, await signer.toHex())
  return signer
}

/** Wipes the identity key and the database key from the secure store (account deletion). */
export async function forgetMessagingKeys(): Promise<void> {
  await SecureStore.deleteItemAsync(IDENTITY_KEY)
  await SecureStore.deleteItemAsync(DATABASE_KEY)
}

async function loadOrCreateDatabaseKey(): Promise<Uint8Array> {
  const saved = await SecureStore.getItemAsync(DATABASE_KEY)
  if (saved && saved.length === 64) return fromHex(saved)
  const key = crypto.getRandomValues(new Uint8Array(32))
  await SecureStore.setItemAsync(DATABASE_KEY, toHex(key))
  return key
}

const READER_RETRY_MS = 5_000
/** After the message reader gives up (no network, for example), it starts again this much later. */
const STREAM_RETRY_MS = 15_000

/** The SDK allows one default message reader per database (`ConsumerOwned`). */
function isReaderHeldElsewhere(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const { details, message, tag } = error as { details?: { code?: unknown }; message?: unknown; tag?: unknown }
  return (
    tag === 'ConsumerOwned' ||
    details?.code === 'ConsumerOwned' ||
    (typeof message === 'string' && message.includes('consumer is already active'))
  )
}

function toText(message: Message, ownInboxId: string, peerInboxId: string | null): MessagingText | undefined {
  if (message.content.kind !== 'text') return undefined
  return {
    conversationId: message.conversationId,
    id: message.id,
    text: message.content.value,
    senderInboxId: message.senderInboxId,
    peerInboxId,
    fromMe: message.senderInboxId === ownInboxId,
    sentAt: new Date(Number(message.sentAt.ns / 1_000_000n)),
  }
}

/** Runs `work`; a failure is ignored. For syncs: the local copy is still worth showing. */
async function quietly(work: () => Promise<unknown>): Promise<void> {
  try {
    await work()
  } catch {
    // Shown from the local copy; the next open tries again.
  }
}

export async function connectMessaging(options: MessagingOptions): Promise<MessagingSession> {
  const signer = await loadOrCreateSigner()
  const encryptionKey = await loadOrCreateDatabaseKey()
  if (encryptionKey.length !== 32) throw new Error('the messaging database key must be 32 bytes')

  const clientOptions: ClientOptions = {
    backend: {
      url: options.serverUrl,
      credentials: {
        async credential(): Promise<Credential> {
          const { token, expiresAt } = await options.getToken()
          return { value: `Bearer ${token}`, expiresAtSeconds: BigInt(Math.floor(Date.parse(expiresAt) / 1000)) }
        },
      },
    },
    storage: { location: 'default', encryptionKey },
  }
  const client = await Client.create(signer, clientOptions).catch(async (error: unknown) => {
    // No answer from the server (no network): open the chats this phone already keeps, encrypted.
    // New messages wait until the network is back. A phone that never opened its chats cannot.
    const identity = await signer.identity()
    return Client.build(identity, { ...clientOptions, allowOffline: true }, generateInboxId(identity)).catch(() => {
      throw error
    })
  })
  const inboxId = client.inboxId

  /** A person is blocked when their inbox is denied on this account (XMTP consent, synced between phones). */
  const isDenied = async (peer: string) =>
    (await client.preferences.consentState({ inboxId: peer, kind: 'inbox' }).catch(() => 'unknown')) === 'denied'

  // The other person of each one-to-one chat, by conversation id: a stream message names only its
  // conversation. Duplicate chats with the same person map to the same person.
  const peers = new Map<string, string | null>()
  async function peerOf(conversationId: string): Promise<string | null> {
    if (peers.has(conversationId)) return peers.get(conversationId) ?? null
    const conversation = await client.conversations.getById(conversationId)
    const peer = conversation && 'peerInboxId' in conversation ? await conversation.peerInboxId() : null
    peers.set(conversationId, peer)
    return peer
  }

  // One default message reader per database. A run of the app that was closed a moment ago can
  // still hold it for a minute or two; the stream then opens again on its own. A reader that gave
  // up for any other reason (no network) is reported and also starts again: the session stays.
  let closed = false
  let stream: ReturnType<typeof client.conversations.streamAllMessages> | null = null
  let receiving: Promise<void> = Promise.resolve()
  let retry: ReturnType<typeof setTimeout> | null = null
  const listen = () => {
    if (closed) return
    const current = client.conversations.streamAllMessages({ consentStates: ['allowed', 'unknown'] })
    stream = current
    receiving = current
      .onValue(async (message) => {
        if (message.content.kind !== 'text') return
        // A blocked person's texts never show, not even in a new chat they open.
        if (message.senderInboxId !== inboxId && (await isDenied(message.senderInboxId))) return
        const text = toText(message, inboxId, await peerOf(message.conversationId).catch(() => null))
        if (text) options.onText(text)
      })
      .catch((error: unknown) => {
        if (closed) return
        if (isReaderHeldElsewhere(error)) {
          retry = setTimeout(listen, READER_RETRY_MS)
          return
        }
        options.onError(error)
        retry = setTimeout(listen, STREAM_RETRY_MS)
      })
  }
  listen()

  return {
    inboxId,
    async sendText(peerInboxId, text) {
      const dm = await client.conversations.createDm(peerInboxId)
      peers.set(dm.id, peerInboxId)
      return dm.sendText(text)
    },
    async history(peerInboxId, limit = 20, local = false) {
      const dm = await client.conversations.getDmByInboxId(peerInboxId)
      if (!dm) return []
      // Texts that came while the app was closed are on the server only until a sync.
      if (!local) await quietly(() => dm.sync())
      const messages = await dm.messages({ limit, direction: 'descending' })
      return messages.flatMap((message) => toText(message, inboxId, peerInboxId) ?? []).reverse()
    },
    async chats(local = false) {
      // New chats and their texts from the time the app was closed; requests included.
      if (!local) await quietly(() => client.conversations.syncAll(['allowed', 'unknown']))
      const dms = await client.conversations.listDms({ consentStates: ['allowed', 'unknown'] })
      const summaries = await Promise.all(
        dms.map(async (dm): Promise<ChatSummary | null> => {
          const peerInboxId = await dm.peerInboxId()
          if (!peerInboxId || (await isDenied(peerInboxId))) return null
          peers.set(dm.id, peerInboxId)
          const [state, newest] = await Promise.all([dm.state(), dm.messages({ limit: 5, direction: 'descending' })])
          const last = newest.map((message) => toText(message, inboxId, peerInboxId)).find(Boolean) ?? null
          return {
            consent: state.consentState,
            createdAt: new Date(Number(dm.createdAt.ns / 1_000_000n)),
            last,
            peerInboxId,
          }
        }),
      )
      const newestFirst = (chat: ChatSummary) => (chat.last?.sentAt ?? chat.createdAt).getTime()
      return summaries
        .filter((chat): chat is ChatSummary => chat !== null)
        .sort((a, b) => newestFirst(b) - newestFirst(a))
    },
    async consentOf(peerInboxId) {
      const dm = await client.conversations.getDmByInboxId(peerInboxId)
      return dm ? (await dm.state()).consentState : 'unknown'
    },
    async setConsent(peerInboxId, consent) {
      const dm = await client.conversations.getDmByInboxId(peerInboxId)
      if (dm) await dm.updateConsentState(consent)
    },
    async signWithIdentity(text) {
      const signature = await signer.sign({ text })
      if (signature.kind !== 'ecdsa') throw new Error('the identity key gave an unexpected signature')
      return signature.value
    },
    async block(peerInboxId) {
      await client.preferences.setConsentStates([{ entity: { inboxId: peerInboxId, kind: 'inbox' }, state: 'denied' }])
      const dm = await client.conversations.getDmByInboxId(peerInboxId)
      if (dm) await dm.updateConsentState('denied')
    },
    async unblock(peerInboxId) {
      await client.preferences.setConsentStates([{ entity: { inboxId: peerInboxId, kind: 'inbox' }, state: 'allowed' }])
      const dm = await client.conversations.getDmByInboxId(peerInboxId)
      if (dm) await dm.updateConsentState('allowed')
    },
    isBlocked: isDenied,
    async blocked() {
      const dms = await client.conversations.listDms({ consentStates: ['allowed', 'unknown', 'denied'] })
      const peers = await Promise.all(dms.map((dm) => dm.peerInboxId().catch(() => undefined)))
      const known = [...new Set(peers.filter((peer): peer is string => Boolean(peer)))]
      const denied = await Promise.all(known.map(async (peer) => ((await isDenied(peer)) ? peer : null)))
      return denied.filter((peer): peer is string => peer !== null)
    },
    async allPeers() {
      const dms = await client.conversations.listDms({ consentStates: ['allowed', 'unknown', 'denied'] })
      const peers = await Promise.all(dms.map((dm) => dm.peerInboxId().catch(() => undefined)))
      return [...new Set(peers.filter((peer): peer is string => Boolean(peer)))]
    },
    async erase() {
      closed = true
      if (retry) clearTimeout(retry)
      await quietly(async () => {
        await stream?.end()
        await receiving
      })
      // The inbox's other phones and the people in its chats stop sending to this phone. Without a
      // network this step is skipped: the keys and the database below go all the same.
      await quietly(() => client.revokeInstallations(signer, [client.installationId]))
      const databasePath = await client.storage.path().catch(() => undefined)
      try {
        await client.storage.delete_()
      } finally {
        await quietly(() => client.end())
        await forgetMessagingKeys()
        await quietly(async () => removeDatabaseFolder(databasePath))
      }
    },
    async disconnect() {
      closed = true
      if (retry) clearTimeout(retry)
      try {
        await stream?.end()
        await receiving
      } finally {
        await client.end()
      }
    },
  }
}
