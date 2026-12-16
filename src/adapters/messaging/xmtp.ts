// The only module that talks to the XMTP SDK. Screens use the session it returns, so the
// messaging protocol can change without touching them.
//
// Keys stay on the phone: the identity key (secp256k1) and the 32-byte database key live
// in the secure store, and the SDK keeps its database encrypted (SQLCipher) with that key.
// The server stores and delivers encrypted envelopes only.
//
// Blocking is XMTP consent: the person's inbox
// and the chat with them are denied on this account, synced to its other phones. Consent does not stop
// anyone from sending, so this module hides a blocked person's chat, texts and new chats itself.

import {
  Client,
  type ClientOptions,
  type Credential,
  encodeText,
  generateInboxId,
  LocalSigningKey,
  type Message,
  type MessageHistoryPosition,
  type MessageRecoveryPosition,
  Timestamp,
} from '@xmtp/react-native-sdk'
import { Directory, Paths } from 'expo-file-system'
import * as SecureStore from 'expo-secure-store'

import {
  assertRoleCanAuthorContent,
  type ChatConsent,
  type ChatSummary,
  type ConversationKind,
  type GroupMemberRole,
  type GroupSpaceMetadata,
  type MessagingOptions,
  type MessagingSession,
  type MessagingText,
  type MessagingToken,
  type OlderMark,
  parseGroupSpaceMetadata,
  serializeGroupSpaceMetadata,
  type SpaceSummary,
} from './port'
import { readableContent } from './readable-content'

export type {
  ChatConsent,
  ChatSummary,
  ConversationKind,
  GroupSpaceMetadata,
  MessagingOptions,
  MessagingSession,
  MessagingText,
  MessagingToken,
  OlderMark,
  SpaceSummary,
}

const IDENTITY_KEY = 'messaging.identity-key'
const DATABASE_KEY = 'messaging.database-key'
/** The inbox this phone has opened with the network: later starts open it from the phone at once. */
const OPENED_KEY = 'messaging.opened-inbox'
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
  await SecureStore.deleteItemAsync(OPENED_KEY)
}

/**
 * Account deletion on a phone whose session did not open: the keys go, and so does the SDK's whole
 * folder of databases (`<files>/xmtp_db`), named after the inbox and useless without the key.
 */
export async function forgetMessagingOnDevice(): Promise<void> {
  await forgetMessagingKeys()
  const folder = new Directory(Paths.document, DATABASE_ROOT)
  if (folder.exists) folder.delete()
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
/** Texts the server does not have are read this many at a time, at most this many pages per chat. */
const UNSENT_PAGE_SIZE = 50
const UNSENT_PAGES = 4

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
  const content = readableContent(message.content)
  if (!content) return undefined
  const fromMe = message.senderInboxId === ownInboxId
  // A text of mine the server does not have yet: kept on the phone, or given up on by the library.
  const delivery = !fromMe
    ? undefined
    : message.deliveryStatus === 'unpublished'
      ? 'sending'
      : message.deliveryStatus === 'failed'
        ? 'failed'
        : undefined
  return {
    conversationId: message.conversationId,
    id: message.id,
    text: 'text' in content ? content.text : '',
    senderInboxId: message.senderInboxId,
    peerInboxId,
    fromMe,
    sentAt: new Date(Number(message.sentAt.ns / 1_000_000n)),
    ...(delivery ? { delivery } : {}),
    ...('unsupported' in content ? { unsupported: true as const } : {}),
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

/**
 * The client of this phone's inbox. A phone that opened its inbox with the network before opens it
 * from its own encrypted database at once, without waiting for the server; new messages and the live
 * reader follow over the network. Such a start trusts the identity state the database keeps, which
 * can predate a removal of this phone on another one; the server still refuses a removed phone.
 * A first start, or a database that does not open that way, goes the full way: with the server, and
 * without a network from the database alone. `online` is true only when the server opened it.
 */
async function openClient(signer: LocalSigningKey, clientOptions: ClientOptions, opened: string | null) {
  if (opened) {
    try {
      const client = await Client.build(await signer.identity(), { ...clientOptions, allowOffline: true }, opened)
      return { client, online: false }
    } catch {
      // The full way below.
    }
  }
  try {
    return { client: await Client.create(signer, clientOptions), online: true }
  } catch (error) {
    // No answer from the server (no network): open the chats this phone already keeps, encrypted.
    // New messages wait until the network is back. A phone that never opened its chats cannot.
    const identity = await signer.identity()
    const client = await Client.build(
      identity,
      { ...clientOptions, allowOffline: true },
      generateInboxId(identity),
    ).catch(() => {
      throw error
    })
    return { client, online: false }
  }
}

export async function connectMessaging(options: MessagingOptions): Promise<MessagingSession> {
  // Each read from the secure store waits on the phone's keystore: the three go together.
  const [signer, encryptionKey, opened] = await Promise.all([
    loadOrCreateSigner(),
    loadOrCreateDatabaseKey(),
    SecureStore.getItemAsync(OPENED_KEY).catch(() => null),
  ])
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
  const { client, online } = await openClient(signer, clientOptions, opened)
  const inboxId = client.inboxId
  // Only an inbox the server opened counts as opened: one from the phone's database alone goes the
  // full way again at the next start.
  if (online && opened !== inboxId) void SecureStore.setItemAsync(OPENED_KEY, inboxId).catch(() => undefined)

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
  // In the background the reader is stopped (`pause`). It opens again only after the stopped one has
  // ended, and only for the latest `resume`: a database has one reader.
  let paused = false
  let stopping: Promise<void> = Promise.resolve()
  let turn = 0
  const listen = () => {
    if (closed || paused) return
    const current = client.conversations.streamAllMessages({ consentStates: ['allowed', 'unknown'] })
    stream = current
    receiving = current
      .onValue(async (message) => {
        if (!readableContent(message.content)) return
        // A blocked person's texts never show, not even in a new chat they open.
        if (message.senderInboxId !== inboxId && (await isDenied(message.senderInboxId))) return
        const text = toText(message, inboxId, await peerOf(message.conversationId).catch(() => null))
        if (text) options.onText(text)
      })
      .catch((error: unknown) => {
        if (closed || paused) return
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
    async prepareText(peerInboxId, text) {
      const dm = await client.conversations.createDm(peerInboxId)
      peers.set(dm.id, peerInboxId)
      return dm.prepareMessage(encodeText(text))
    },
    async publishText(peerInboxId, id) {
      const dm = await client.conversations.createDm(peerInboxId)
      // A text a sync already sent is not sent again.
      if ((await client.conversations.getMessageById(id))?.deliveryStatus !== 'published') await dm.publishMessage(id)
      const kept = await client.conversations.getMessageById(id)
      const text = kept ? toText(kept, inboxId, peerInboxId) : undefined
      if (!text) return null
      // The server has it: the phone's copy may say so only after the next sync.
      const { delivery: _delivery, ...sent } = text
      return sent
    },
    async deleteText(peerInboxId, id) {
      const dm = await client.conversations.getDmByInboxId(peerInboxId)
      if (dm) await dm.deleteMessage(id)
    },
    async unsentTexts() {
      // `messages` pages what the server has; the rows it does not have come from the recovery page.
      const dms = await client.conversations.listDms({ consentStates: ['allowed', 'unknown'] })
      const perChat = await Promise.all(
        dms.map(async (dm) => {
          const peerInboxId = await dm.peerInboxId()
          if (!peerInboxId) return []
          peers.set(dm.id, peerInboxId)
          const found: MessagingText[] = []
          let after: MessageRecoveryPosition | undefined
          for (let page = 0; page < UNSENT_PAGES; page += 1) {
            const read = await dm.messageRecoveryPage({ limit: UNSENT_PAGE_SIZE }, undefined, after)
            for (const message of read.messages) {
              const text = toText(message, inboxId, peerInboxId)
              if (text?.fromMe && text.delivery && !text.unsupported) found.push(text)
            }
            if (!read.hasMore || !read.lastPosition) break
            after = read.lastPosition
          }
          return found
        }),
      )
      return perChat.flat().sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime())
    },
    async history(peerInboxId, limit = 20, local = false) {
      const dm = await client.conversations.getDmByInboxId(peerInboxId)
      if (!dm) return []
      // Texts that came while the app was closed are on the server only until a sync.
      if (!local) await quietly(() => dm.sync())
      const messages = await dm.messages({ limit, direction: 'descending' })
      return messages.flatMap((message) => toText(message, inboxId, peerInboxId) ?? []).reverse()
    },
    async olderHistory(peerInboxId, from, limit = 50) {
      const dm = await client.conversations.getDmByInboxId(peerInboxId)
      if (!dm) return { next: null, texts: [] }
      // The phone's own copy: a sync has brought every message there, so scrolling up never waits for the
      // network. Paged the library's way: the first read filters by time, each next one goes on from the
      // last row the previous read took — receipts, reactions and rows it could not read included — so no
      // message is skipped, and two messages of one moment are both read.
      const page = from.position
        ? await dm.messageHistoryPage({ direction: 'descending', limit }, from.position as MessageHistoryPosition)
        : await dm.messageHistoryPage({ direction: 'descending', limit, sentBefore: new Timestamp(from.beforeNs) })
      const last = page.lastPosition
      return {
        next: page.hasMore && last ? { beforeNs: last.sentAt.ns, position: last } : null,
        texts: page.messages
          .flatMap((message) => toText(message, inboxId, peerInboxId) ?? [])
          .sort((a, b) => a.sentAt.getTime() - b.sentAt.getTime()),
      }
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
    async spaces(local = false) {
      // Only groups the person accepted. A group a stranger added them to has consent "unknown" and
      // waits: the requests step lists one-to-one chats only, so such a group is not shown at all.
      if (!local) await quietly(() => client.conversations.syncAll(['allowed']))
      const groups = await client.conversations.listGroups({ consentStates: ['allowed'] })
      const summaries = await Promise.all(
        groups.map(async (group): Promise<SpaceSummary | null> => {
          const [state, newest, members] = await Promise.all([
            group.state(),
            group.messages({ direction: 'descending', limit: 5 }),
            group.members().catch(() => null),
          ])
          if (state.common.consentState !== 'allowed') return null
          let metadata: GroupSpaceMetadata
          try {
            metadata = state.appData
              ? parseGroupSpaceMetadata(state.appData)
              : {
                  access: 'invite_only',
                  kind: 'group',
                  nothingLeaves: false,
                  title: state.name.trim() || 'Group',
                  v: 1,
                }
          } catch {
            return null
          }
          const last =
            newest
              .map((message) => {
                const converted = toText(message, inboxId, null)
                return converted ? { ...converted, conversationKind: metadata.kind } : undefined
              })
              .find(Boolean) ?? null
          return {
            consent: state.common.consentState,
            conversationId: group.id,
            createdAt: new Date(Number(group.createdAt.ns / 1_000_000n)),
            kind: metadata.kind,
            last,
            ...(members && members.length > 0 ? { memberCount: members.length } : {}),
            metadata,
          }
        }),
      )
      const newestFirst = (space: SpaceSummary) => (space.last?.sentAt ?? space.createdAt).getTime()
      return summaries
        .filter((space): space is SpaceSummary => space !== null)
        .sort((a, b) => newestFirst(b) - newestFirst(a))
    },
    async createSpace(memberInboxIds, metadata) {
      const appData = serializeGroupSpaceMetadata(metadata)
      const group = await client.conversations.createGroup([...memberInboxIds], {
        appData,
        description: metadata.description,
        name: metadata.title,
      })
      return group.id
    },
    async spaceHistory(conversationId, limit = 40, local = false) {
      const groups = await client.conversations.listGroups({ consentStates: ['allowed'] })
      const group = groups.find((item) => item.id === conversationId)
      if (!group) return []
      if (!local) await quietly(() => group.sync())
      const [state, messages] = await Promise.all([group.state(), group.messages({ direction: 'descending', limit })])
      let kind: ConversationKind = 'group'
      try {
        if (state.appData) kind = parseGroupSpaceMetadata(state.appData).kind
      } catch {
        kind = 'group'
      }
      const allowed: MessagingText[] = []
      for (const message of messages) {
        if (message.senderInboxId !== inboxId && (await isDenied(message.senderInboxId))) continue
        const converted = toText(message, inboxId, null)
        if (converted) allowed.push({ ...converted, conversationKind: kind })
      }
      return allowed.reverse()
    },
    async sendSpaceText(conversationId, text, fallbackRole: GroupMemberRole = 'member') {
      // Writing into a group nobody accepted would accept it silently: only accepted groups take posts.
      const groups = await client.conversations.listGroups({ consentStates: ['allowed'] })
      const group = groups.find((item) => item.id === conversationId)
      if (!group) throw new Error('Space conversation not found.')
      const state = await group.state()
      const metadata: GroupSpaceMetadata = state.appData
        ? parseGroupSpaceMetadata(state.appData)
        : {
            access: 'invite_only',
            kind: 'group',
            nothingLeaves: false,
            title: state.name.trim() || 'Group',
            v: 1,
          }
      const role: GroupMemberRole = metadata.roles?.[inboxId] ?? fallbackRole
      assertRoleCanAuthorContent(role, metadata.kind)
      return group.sendText(text)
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
    pause() {
      if (closed || paused) return
      paused = true
      turn += 1
      if (retry) clearTimeout(retry)
      retry = null
      const current = stream
      const done = receiving
      stream = null
      stopping = quietly(async () => {
        await current?.end()
        await done
      })
    },
    resume() {
      if (closed || !paused) return
      paused = false
      turn += 1
      const mine = turn
      void stopping.then(() => {
        if (mine === turn) listen()
      })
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
