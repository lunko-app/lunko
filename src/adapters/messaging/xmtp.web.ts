// The web and desktop twin of ./xmtp.ts: the same MessagingSession over @xmtp/browser-sdk, which
// runs the SDK in its own Worker and keeps its database in the browser's private file system (OPFS).
// Screens import `@/adapters/messaging`; Metro picks this file for the web build, so they never
// know which SDK answers.
//
// The browser SDK takes no database key (its options name a location only, and its WebAssembly
// build has no SQLCipher), so every message it keeps would lie on disk as plain text, unlike the
// phone's SQLCipher database. connectMessaging therefore refuses on a computer, before any key is
// made and before the SDK touches the disk. sessionOverClient is the seam a client with an
// encrypted database will use; the contract tests drive it with a stand-in.
// No money key or seed phrase ever passes through this file.

import { type Client, type LocalSigningKey, type Message, Storage } from '@xmtp/browser-sdk'

import { platformSecureKV } from '@/adapters/storage/local-store'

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
  parseGroupSpaceMetadata,
  type RecoveryIdentity,
  serializeGroupSpaceMetadata,
  type SpaceSummary,
} from './port'

export type {
  ChatConsent,
  ChatSummary,
  ConversationKind,
  GroupSpaceMetadata,
  MessagingOptions,
  MessagingSession,
  MessagingText,
  MessagingToken,
  SpaceSummary,
}

/** The same slot names as on the phone, so a later key move between devices needs no mapping. */
export const IDENTITY_KEY = 'messaging.identity-key'
/** The phone keeps a database key here; the browser SDK has none, and a computer never writes one. */
export const DATABASE_KEY = 'messaging.database-key'

/** Chats on a computer wait for a database encrypted with a key of ours; the browser SDK cannot keep one. */
export class MessagingDatabaseNotEncryptedError extends Error {
  constructor() {
    super('the messaging database on this computer cannot be encrypted, so no chat opens here')
    this.name = 'MessagingDatabaseNotEncryptedError'
  }
}

/** Wipes the identity key (and a database key, should one ever be there) from SecureKV. */
export async function forgetMessagingKeys(): Promise<void> {
  const store = platformSecureKV()
  await store.deleteItem(IDENTITY_KEY)
  await store.deleteItem(DATABASE_KEY)
}

/** Removes everything the SDK keeps in this window's private file system. */
async function clearSdkStorage(): Promise<void> {
  const admin = await Storage.admin()
  try {
    await admin.clearAll()
  } finally {
    await admin.end()
  }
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

/** The metadata of a group without LUNKO metadata: a closed group under its own name. */
function plainGroup(name: string): GroupSpaceMetadata {
  return { access: 'invite_only', kind: 'group', nothingLeaves: false, title: name.trim() || 'Group', v: 1 }
}

/**
 * Refuses on a computer: the SDK's database would keep every message unencrypted on disk. Nothing
 * is made or written first: no identity key, no database, no request to the server.
 */
export async function connectMessaging(_options: MessagingOptions): Promise<MessagingSession> {
  throw new MessagingDatabaseNotEncryptedError()
}

/** Refuses on a computer: the recovery key signs on a phone (xmtp.ts). */
export async function signWithRecoveryIdentity(_recovery: RecoveryIdentity, _text: string): Promise<Uint8Array> {
  throw new MessagingDatabaseNotEncryptedError()
}

/** Refuses on a computer for the same reason: a recovery key makes the inbox on a phone (xmtp.ts). */
export async function makeInboxWithRecovery(
  _recovery: RecoveryIdentity,
  _options: Pick<MessagingOptions, 'serverUrl' | 'getToken'>,
): Promise<string> {
  throw new MessagingDatabaseNotEncryptedError()
}

/** Refuses on a computer for the same reason: a recovery key opens the inbox on a phone (xmtp.ts). */
export async function openInboxWithRecovery(
  _recovery: RecoveryIdentity,
  _expectedInboxId: string | null,
  _options: Pick<MessagingOptions, 'serverUrl' | 'getToken'>,
): Promise<string> {
  throw new MessagingDatabaseNotEncryptedError()
}

/** Refuses on a computer: joining an account by QR keeps its messaging key on a phone for now (xmtp.ts). */
export async function linkIdentityAddress(): Promise<string> {
  throw new MessagingDatabaseNotEncryptedError()
}

/** Refuses on a computer, as above. */
export async function signLinkText(_text: string): Promise<string> {
  throw new MessagingDatabaseNotEncryptedError()
}

/** Refuses on a computer, as above. */
export async function waitForLinkedInbox(
  _inboxId: string,
  _options: Pick<MessagingOptions, 'serverUrl' | 'getToken'>,
  _until: number,
): Promise<string | null> {
  throw new MessagingDatabaseNotEncryptedError()
}

/** The messaging session over an SDK client whose database is encrypted, signed with `signer`. */
export function sessionOverClient(
  client: Client,
  signer: LocalSigningKey,
  options: MessagingOptions,
): MessagingSession {
  const inboxId = client.inboxId

  /** A person is blocked when their inbox is denied on this account (XMTP consent, synced between devices). */
  const isDenied = async (peer: string) =>
    (await client.preferences.consentState({ inboxId: peer, kind: 'inbox' }).catch(() => 'unknown')) === 'denied'

  const peers = new Map<string, string | null>()
  async function peerOf(conversationId: string): Promise<string | null> {
    if (peers.has(conversationId)) return peers.get(conversationId) ?? null
    const conversation = await client.conversations.getById(conversationId)
    const peer = conversation && 'peerInboxId' in conversation ? await conversation.peerInboxId() : null
    peers.set(conversationId, peer)
    return peer
  }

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

  async function acceptedGroup(conversationId: string) {
    const groups = await client.conversations.listGroups({ consentStates: ['allowed'] })
    return groups.find((item) => item.id === conversationId) ?? null
  }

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
      if (!local) await quietly(() => dm.sync())
      const messages = await dm.messages({ limit, direction: 'descending' })
      return messages.flatMap((message) => toText(message, inboxId, peerInboxId) ?? []).reverse()
    },
    async chats(local = false) {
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
            metadata = state.appData ? parseGroupSpaceMetadata(state.appData) : plainGroup(state.name)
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
      const group = await acceptedGroup(conversationId)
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
      const group = await acceptedGroup(conversationId)
      if (!group) throw new Error('Space conversation not found.')
      const state = await group.state()
      const metadata = state.appData ? parseGroupSpaceMetadata(state.appData) : plainGroup(state.name)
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
      const all = await Promise.all(dms.map((dm) => dm.peerInboxId().catch(() => undefined)))
      const known = [...new Set(all.filter((peer): peer is string => Boolean(peer)))]
      const denied = await Promise.all(known.map(async (peer) => ((await isDenied(peer)) ? peer : null)))
      return denied.filter((peer): peer is string => peer !== null)
    },
    async allPeers() {
      const dms = await client.conversations.listDms({ consentStates: ['allowed', 'unknown', 'denied'] })
      const all = await Promise.all(dms.map((dm) => dm.peerInboxId().catch(() => undefined)))
      return [...new Set(all.filter((peer): peer is string => Boolean(peer)))]
    },
    async erase() {
      closed = true
      if (retry) clearTimeout(retry)
      await quietly(async () => {
        await stream?.end()
        await receiving
      })
      // The inbox's other devices stop sending to this computer; without a network this step is
      // skipped, and the key and the database below go all the same.
      await quietly(() => client.revokeInstallations(signer, [client.installationId]))
      try {
        await quietly(() => client.end())
        await clearSdkStorage()
      } finally {
        await forgetMessagingKeys()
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
