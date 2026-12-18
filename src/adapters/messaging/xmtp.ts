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
  type BackendSource,
  type ClientOptions,
  type Credential,
  type Dm,
  encodeText,
  generateInboxId,
  LocalSigningKey,
  type Message,
  type MessageHistoryPosition,
  type MessageRecoveryPosition,
  inboxIdForWithBackend,
  inboxStatesWithBackend,
  type PublicIdentity,
  Timestamp,
  verifySignedWithPublicKey,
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
  type InboxDevices,
  type MessagingText,
  type OwnDeviceNote,
  type MessagingToken,
  type OlderMark,
  parseGroupSpaceMetadata,
  type RecoveryIdentity,
  serializeGroupSpaceMetadata,
  type SpaceSummary,
} from './port'
import { readableContent } from './readable-content'
import {
  announceDevice as announceOwnDevice,
  DEVICES_GROUP,
  type DevicesTools,
  isOwnDevicesGroup,
  notesOfGroups,
  ownDevicesGroups,
  parseNote,
} from './devices-group'
import {
  cancelKept,
  chatWriteQueue,
  type ChatWithKeptText,
  heldByDm,
  heldByGroup,
  keepHeldAgain,
  newDeviceCheck,
  publishKept,
} from './new-devices'
import { membershipChanges, type RevokedCleanup, SWEEP_AGAIN_MS, sweepRevoked } from './revoked-devices'
import {
  adoptRecovery,
  joinAccountInbox,
  lookupInbox,
  makeAccountInbox,
  replaceRecovery,
  revokeOthers,
  type InboxKeys,
  type OpenClient,
  sameIdentity,
  startLink,
  type TemporaryInstallations,
} from './recovery-inbox'

export type {
  ChatConsent,
  ChatSummary,
  ConversationKind,
  GroupSpaceMetadata,
  InboxDevices,
  MessagingOptions,
  MessagingSession,
  MessagingText,
  MessagingToken,
  OlderMark,
  SpaceSummary,
  RecoveryIdentity,
  OwnDeviceNote,
}

const IDENTITY_KEY = 'messaging.identity-key'
const DATABASE_KEY = 'messaging.database-key'
/** The inbox this phone has opened with the network: later starts open it from the phone at once. */
const OPENED_KEY = 'messaging.opened-inbox'
/** The temporary installations of a recovery key a break left in the inbox (ids, JSON): the next try revokes them. */
const TEMPORARY_KEY = 'messaging.temporary-installations'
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

/** A new phone joining an account by QR: its messaging address (made now and kept for its session), lower case. */
export async function linkIdentityAddress(): Promise<string> {
  const signer = await loadOrCreateSigner()
  return (await signer.identity()).identifier.toLowerCase()
}

/** The new phone signs the text an account's device left for it — its own addition to the inbox; the signature, hex. */
export async function signLinkText(text: string): Promise<string> {
  const signer = await loadOrCreateSigner()
  const signature = await signer.sign({ text })
  if (signature.kind !== 'ecdsa') throw new Error('the messaging library signed in another way')
  return toHex(signature.value)
}

/**
 * Until `until`, asks the network whether this phone's identity is in `inboxId` yet (the account's device applies the
 * signature a moment after it reads it). Once it is: the inbox's recovery address; null when time ran out.
 */
export async function waitForLinkedInbox(
  inboxId: string,
  options: Pick<MessagingOptions, 'serverUrl' | 'getToken'>,
  until: number,
): Promise<string | null> {
  const signer = await loadOrCreateSigner()
  const address = (await signer.identity()).identifier
  const backend = backendOf(options)
  while (Date.now() < until) {
    if (await Client.isAddressAuthorized(inboxId, address, backend).catch(() => false)) {
      const [state] = await Client.inboxStates([inboxId], backend)
      return state ? state.recoveryIdentity.identifier.toLowerCase() : null
    }
    await new Promise((resolve) => setTimeout(resolve, LINK_POLL_MS))
  }
  return null
}

/** Wipes the identity key and the database key from the secure store (account deletion). */
export async function forgetMessagingKeys(): Promise<void> {
  await SecureStore.deleteItemAsync(IDENTITY_KEY)
  await SecureStore.deleteItemAsync(DATABASE_KEY)
  await SecureStore.deleteItemAsync(OPENED_KEY)
  await SecureStore.deleteItemAsync(TEMPORARY_KEY)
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

function backendOf(options: Pick<MessagingOptions, 'serverUrl' | 'getToken'>): BackendSource {
  return {
    url: options.serverUrl,
    credentials: {
      async credential(): Promise<Credential> {
        const { token, expiresAt } = await options.getToken()
        return { value: `Bearer ${token}`, expiresAtSeconds: BigInt(Math.floor(Date.parse(expiresAt) / 1000)) }
      },
    },
  }
}

function clientOptionsOf(
  options: Pick<MessagingOptions, 'serverUrl' | 'getToken'>,
  encryptionKey: Uint8Array,
): ClientOptions {
  return { backend: backendOf(options), storage: { location: 'default', encryptionKey } }
}

/**
 * The library's own signer over the recovery identity's private key. It must read the address the app
 * derived (util/recovery-keys.ts), or nothing is signed: a mismatch would put another key in charge.
 */
async function recoverySignerOf(recovery: RecoveryIdentity): Promise<LocalSigningKey> {
  const signer = await LocalSigningKey.fromBytes(recovery.privateKey)
  const identity = await signer.identity()
  if (identity.kind !== 'ethereum' || identity.identifier.toLowerCase() !== recovery.address) {
    throw new Error('the messaging library reads another address from the recovery key')
  }
  return signer
}

/** Signs `text` with the recovery identity (EIP-191): the inbox binding on Lunko Edge, where it is the first identity. */
export async function signWithRecoveryIdentity(recovery: RecoveryIdentity, text: string): Promise<Uint8Array> {
  const signature = await (await recoverySignerOf(recovery)).sign({ text })
  if (signature.kind !== 'ecdsa') throw new Error('the recovery key gave an unexpected signature')
  return signature.value
}

/** The ids `joinAccountInbox` writes down; an unreadable note counts as empty. */
const temporaryInstallations: TemporaryInstallations = {
  async read() {
    try {
      const ids: unknown = JSON.parse((await SecureStore.getItemAsync(TEMPORARY_KEY)) ?? '[]')
      return Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []
    } catch {
      return []
    }
  },
  async write(ids) {
    if (ids.length === 0) await SecureStore.deleteItemAsync(TEMPORARY_KEY)
    else await SecureStore.setItemAsync(TEMPORARY_KEY, JSON.stringify(ids))
  },
}

/**
 * Runs an inbox step of the recovery key (recovery-inbox.ts) on this phone, before any session, then notes the inbox
 * as opened: later starts open it with this phone's identity. Either step leaves this phone's installation its own
 * identity's, so «Replace the key» never takes it away. Returns the inbox's id.
 */
async function withRecoveryKeys(
  recovery: RecoveryIdentity,
  options: Pick<MessagingOptions, 'serverUrl' | 'getToken'>,
  step: (open: OpenClient<LocalSigningKey, Client>, keys: InboxKeys<LocalSigningKey>) => Promise<Client>,
): Promise<string> {
  const [signer, encryptionKey, keyOfRecovery] = await Promise.all([
    loadOrCreateSigner(),
    loadOrCreateDatabaseKey(),
    recoverySignerOf(recovery),
  ])
  const open: OpenClient<LocalSigningKey, Client> = (who, where) =>
    Client.create(
      who,
      where === 'phone'
        ? clientOptionsOf(options, encryptionKey)
        : { backend: backendOf(options), storage: { location: 'inMemory' } },
    )
  const client = await step(open, { phone: signer, recovery: keyOfRecovery })
  try {
    await SecureStore.setItemAsync(OPENED_KEY, client.inboxId)
    return client.inboxId
  } finally {
    await quietly(() => client.end())
  }
}

/** A new account's inbox: this phone's identity makes it, the recovery key's identity becomes its recovery identity. */
export function makeInboxWithRecovery(
  recovery: RecoveryIdentity,
  options: Pick<MessagingOptions, 'serverUrl' | 'getToken'>,
): Promise<string> {
  return withRecoveryKeys(recovery, options, (open, keys) => makeAccountInbox(open, keys))
}

/**
 * The account's inbox on a new phone, by the recovery key: the inbox the account binds (`expectedInboxId`), or nothing
 * joins; null when Edge knows none (an account back from a deletion), then the inbox the key guards. A client of the
 * key's identity, kept in memory, adds this phone's identity; the phone opens the inbox with its own identity and the
 * key revokes the temporary installation.
 */
export function openInboxWithRecovery(
  recovery: RecoveryIdentity,
  expectedInboxId: string | null,
  options: Pick<MessagingOptions, 'serverUrl' | 'getToken'>,
): Promise<string> {
  return withRecoveryKeys(recovery, options, (open, keys) =>
    joinAccountInbox(
      open,
      keys,
      expectedInboxId,
      temporaryInstallations,
      lookupInbox(
        (identity) => inboxIdForWithBackend(backendOf(options), identity as PublicIdentity),
        (inboxIds) => inboxStatesWithBackend(backendOf(options), inboxIds),
      ),
    ),
  )
}

const READER_RETRY_MS = 5_000
/** How often a phone joining by QR asks whether it is in the inbox yet. */
const LINK_POLL_MS = 2_000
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

  const clientOptions = clientOptionsOf(options, encryptionKey)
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

  // A kept text goes after the devices the chat may not hold yet (new-devices.ts), checked as it is about to go.
  const writeForPeer = chatWriteQueue()
  const newDevices = newDeviceCheck(async (ids) => client.inboxStates([...ids], true), client.installationId)
  const isSent = async (id: string) => (await client.conversations.getMessageById(id))?.deliveryStatus === 'published'
  const memory = options.memoryOf?.(inboxId)
  /** Texts held in this run: their send is on its way, so the recovery of a start leaves them alone. */
  const heldNow = new Set<string>()
  const withKeptText = (dm: Dm, peerInboxId: string): ChatWithKeptText => ({
    cancel: (id) => cancelKept(dm, id, () => isSent(id)),
    heldDevices: () => heldByDm(dm, memory?.devices),
    hold: (id, text) => {
      heldNow.add(id)
      memory?.held.put({ atMs: Date.now(), id, peerInboxId, text })
    },
    forget: (devices) => memory?.devices.remove(dm.id, devices),
    id: dm.id,
    release: (id) => memory?.held.drop(id),
    remember: (devices) => memory?.devices.add(dm.id, devices),
    introduce: () => {
      const hello = options.newDeviceHello?.(peerInboxId) ?? null
      return hello === null ? dm.sendReadReceipt() : dm.sendText(hello)
    },
    keep: (text) => dm.prepareMessage(encodeText(text)),
    memberInboxIds: async () => [inboxId, peerInboxId],
    publish: (id) => dm.publishMessage(id),
  })

  async function peerOf(conversationId: string): Promise<string | null> {
    if (peers.has(conversationId)) return peers.get(conversationId) ?? null
    const conversation = await client.conversations.getById(conversationId)
    const peer = conversation && 'peerInboxId' in conversation ? await conversation.peerInboxId() : null
    peers.set(conversationId, peer)
    return peer
  }

  // The hidden group of the account's own devices (devices-group.ts): the library's calls for this client.
  type Group = Awaited<ReturnType<typeof client.conversations.listGroups>>[number]
  const devices: DevicesTools<Group> = {
    inboxId,
    installationId: client.installationId,
    async listGroups(strict) {
      const syncing = () => client.conversations.syncAll(['allowed', 'unknown'])
      await (strict ? syncing() : quietly(syncing))
      return client.conversations.listGroups({ consentStates: ['allowed', 'unknown'] })
    },
    createGroup: () => client.conversations.createGroup([], { appData: DEVICES_GROUP, description: '', name: '' }),
    readPage: (group, afterNs, limit) =>
      group.messages({
        direction: 'ascending',
        limit,
        ...(afterNs === null ? {} : { sentAfter: new Timestamp(afterNs) }),
      }),
    sign: (text) => client.signWithInstallationKey(text),
    verify: (text, signature, installation) => verifySignedWithPublicKey(text, signature, fromHex(installation)),
  }
  // A group with the devices mark is never a space. Only the account's own one carries notes another device answers;
  // whether it is own is asked each time (a member can join or leave), the mark alone is kept.
  const markedGroups = new Map<string, boolean>()
  async function markOf(conversationId: string): Promise<'own' | 'other' | null> {
    if (markedGroups.get(conversationId) === false) return null
    const conversation = await client.conversations.getById(conversationId).catch(() => null)
    if (!conversation || 'peerInboxId' in conversation) return null
    if (!markedGroups.has(conversationId)) {
      markedGroups.set(conversationId, (await conversation.state()).appData === DEVICES_GROUP)
    }
    if (!markedGroups.get(conversationId)) return null
    return (await isOwnDevicesGroup(conversation, inboxId)) ? 'own' : 'other'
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
        const peer = await peerOf(message.conversationId).catch(() => null)
        // The notes of the account's own devices are for this module only; another device's note is answered.
        const mark = peer === null ? await markOf(message.conversationId).catch(() => null) : null
        if (mark !== null) {
          const { content } = message
          const own = mark === 'own' && message.senderInboxId === inboxId && content.kind === 'text'
          const note = own ? parseNote(content.value) : null
          if (note && note.fields.installation !== client.installationId) options.onDeviceNote?.()
          return
        }
        const text = toText(message, inboxId, peer)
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

  // After a revoke this phone takes the device out of every accepted chat (revoked-devices.ts): the list is written
  // down before the revoke, so a stopped app goes on with it at its next start.
  let pendingCleanup: RevokedCleanup | null = null
  const cleanup = memory?.revoked ?? {
    read: () => pendingCleanup,
    write: (next: RevokedCleanup | null) => void (pendingCleanup = next),
  }
  async function acceptedChats(): Promise<string[]> {
    const [dms, groups] = await Promise.all([
      client.conversations.listDms({ consentStates: ['allowed'], orderBy: 'lastActivity' }),
      client.conversations.listGroups({ consentStates: ['allowed'], orderBy: 'lastActivity' }),
    ])
    // The liveliest chats first: the next message is most likely there, and a hundred chats take most of a minute.
    // Two chats with one person read as one; a device sits in each of them.
    const people = await Promise.all(dms.map(async (dm) => [...(await dm.duplicateDms().catch(() => [])), dm]))
    return [...new Set([...people.flat(), ...groups].map((chat) => chat.id))]
  }
  let sweeping = false
  let sweepTimer: ReturnType<typeof setTimeout> | null = null
  function cleanUpChats() {
    if (closed || sweeping || !cleanup.read()) return
    if (sweepTimer) clearTimeout(sweepTimer)
    sweepTimer = null
    sweeping = true
    void sweepRevoked({
      chats: acceptedChats,
      memory: cleanup,
      present: async () => new Set((await client.inboxState(true)).installations.map((item) => item.id)),
      async withChat(id, work) {
        if (closed) throw new Error('the session is closed')
        const chat = await client.conversations.getById(id)
        if (!chat) return 'gone'
        const common = {
          changes: async () => membershipChanges((await chat.debugInfo()).localCommitLog),
          silent: () => chat.sendReadReceipt(),
          sync: () => chat.sync(),
        }
        if ('peerInboxId' in chat) {
          const peer = await chat.peerInboxId()
          if (!peer || (await chat.state()).consentState !== 'allowed') return 'gone'
          await writeForPeer(peer, () => work({ ...common, devices: async () => null }))
          return 'done'
        }
        if ((await chat.state()).common.consentState !== 'allowed') return 'gone'
        await work({ ...common, devices: async () => new Set((await heldByGroup(chat)).ids) })
        return 'done'
      },
    })
      .catch(() => SWEEP_AGAIN_MS)
      .then((wait) => {
        sweeping = false
        if (wait !== null && !closed) sweepTimer = setTimeout(cleanUpChats, wait)
      })
  }
  cleanUpChats()

  /** Runs `revoke` with the chats to clean up written down before it, and timed from its end. */
  async function revokeAndCleanUp(revoke: () => Promise<void>): Promise<void> {
    // A list that cannot be read never stops a revoke: it stays marked unread, and the clean-up reads it.
    const unread = (error: unknown) => (options.onError(error), null)
    const [state, chats] = await Promise.all([client.inboxState(true), acceptedChats().catch(unread)])
    const devices = state.installations.map((item) => item.id).filter((id) => id !== client.installationId)
    // Devices a revoke before this one took out may still be in some chats: they stay on the list.
    const earlier = cleanup.read()?.devices ?? []
    const note = () => {
      try {
        cleanup.write({ at: Date.now(), chats, devices: [...new Set([...earlier, ...devices])] })
      } catch (error) {
        // A list that cannot be kept never stops a revoke.
        options.onError(error)
      }
    }
    note()
    try {
      await revoke()
    } finally {
      note()
      cleanUpChats()
    }
  }

  return {
    inboxId,
    async enableWake(url, signingKey) {
      const state = await client.enableNotifications({
        channel: { kind: 'http', url, signingKey },
        consentStates: ['allowed'],
        includeWelcomes: true,
        includeSyncGroups: false,
        includeCommits: false,
      })
      if (state.kind !== 'enabled') throw new Error('Registration unavailable')
    },
    async disableWake() {
      await client.disableNotifications()
    },
    async sendText(peerInboxId, text) {
      return writeForPeer(peerInboxId, async () => {
        const dm = await client.conversations.createDm(peerInboxId)
        peers.set(dm.id, peerInboxId)
        return dm.sendText(text)
      })
    },
    async prepareText(peerInboxId, text) {
      return writeForPeer(peerInboxId, async () => {
        const dm = await client.conversations.createDm(peerInboxId)
        peers.set(dm.id, peerInboxId)
        return dm.prepareMessage(encodeText(text))
      })
    },
    async publishText(peerInboxId, id, keptAgain) {
      return writeForPeer(peerInboxId, async () => {
        const dm = await client.conversations.createDm(peerInboxId)
        const before = await client.conversations.getMessageById(id)
        let sentId = id
        // A text a sync already sent is not sent again.
        if (before?.deliveryStatus !== 'published') {
          const text = before ? toText(before, inboxId, peerInboxId)?.text : undefined
          if (text === undefined) await dm.publishMessage(id)
          else sentId = await publishKept(withKeptText(dm, peerInboxId), newDevices, id, text, keptAgain)
        }
        const kept = await client.conversations.getMessageById(sentId)
        const text = kept ? toText(kept, inboxId, peerInboxId) : undefined
        if (!text) return null
        // The server has it: the phone's copy may say so only after the next sync.
        const { delivery: _delivery, ...sent } = text
        return sent
      })
    },
    async deleteText(peerInboxId, id) {
      return writeForPeer(peerInboxId, async () => {
        const dm = await client.conversations.getDmByInboxId(peerInboxId)
        if (dm) await dm.deleteMessage(id)
      })
    },
    async unsentTexts() {
      // A text the app held when it was stopped is kept again first, so it is among them (new-devices.ts).
      if (memory) {
        await keepHeldAgain(memory.held, heldNow, async (held) => {
          const dm = await client.conversations.createDm(held.peerInboxId)
          return {
            has: async (id) => (await client.conversations.getMessageById(id)) != null,
            keep: (text) => dm.prepareMessage(encodeText(text)),
            keptSince: async (text, atMs) => {
              const since = BigInt(atMs) * 1_000_000n
              const [sent, unsent] = await Promise.all([
                dm.messages({ direction: 'ascending', limit: UNSENT_PAGE_SIZE, sentAfter: new Timestamp(since - 1n) }),
                dm.messageRecoveryPage({ limit: UNSENT_PAGE_SIZE }, undefined, undefined),
              ])
              return [...sent, ...unsent.messages].some(
                (message) =>
                  message.senderInboxId === inboxId &&
                  message.sentAt.ns >= since &&
                  toText(message, inboxId, held.peerInboxId)?.text === text,
              )
            },
          }
        })
      }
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
    async inboxDevices(): Promise<InboxDevices> {
      const [state, own] = await Promise.all([client.inboxState(true), signer.identity()])
      return {
        installations: state.installations.map((item) => ({
          createdAt: item.createdAt ? item.createdAt.date.getTime() : null,
          id: item.id,
          own: item.id === client.installationId,
        })),
        recoveryAddress: state.recoveryIdentity.identifier.toLowerCase(),
        recoveryIsThisPhone: sameIdentity(state.recoveryIdentity, own),
      }
    },
    async adoptRecoveryIdentity(recovery) {
      await adoptRecovery(client, { phone: signer, recovery: await recoverySignerOf(recovery) })
    },
    async revokeOtherDevices(recovery) {
      const keys = { phone: signer, recovery: await recoverySignerOf(recovery) }
      await revokeAndCleanUp(() => revokeOthers(client, keys))
    },
    async replaceRecoveryIdentity(from, to) {
      const [oldKey, newKey] = await Promise.all([recoverySignerOf(from), recoverySignerOf(to)])
      await replaceRecovery(client, oldKey, newKey)
    },
    async ownDevices() {
      return notesOfGroups(devices, await ownDevicesGroups(devices, false), false)
    },
    async announceDevice({ subject, name }) {
      const [own, state] = await Promise.all([signer.identity(), client.inboxState(false)])
      // Only the notes of installations still in the inbox count as read: a revoked device is not confirmed.
      const present = new Set(state.installations.map((item) => item.id))
      await announceOwnDevice(devices, { address: own.identifier.toLowerCase(), name, subject }, present)
    },
    async linkDevice(address) {
      const link = await startLink(client, address)
      return { text: link.text, finish: (signatureHex) => link.finish(fromHex(signatureHex)) }
    },
    async revokeDevice(recovery, device) {
      const keyOfRecovery = await recoverySignerOf(recovery)
      const [target, own, state] = await Promise.all([
        keyOfRecovery.identity(),
        signer.identity(),
        client.inboxState(true),
      ])
      if (device.installation === client.installationId) throw new Error('a phone does not revoke itself')
      const { installation, address } = device
      await revokeAndCleanUp(async () => {
        if (installation !== null && state.installations.some((item) => item.id === installation)) {
          await client.revokeInstallations(keyOfRecovery, [installation])
        }
        // Its identity leaves too, or it could open a new installation with it. A device that never wrote its note
        // has no known identity: then every identity no note of another open device names leaves, all but this
        // phone's and the recovery identity. A device still joining at that moment loses its identity with it and
        // joins again by QR. Only what this phone has synced just now counts: a failed sync stops the step.
        let leaves = (identifier: string) => identifier === address
        if (address === null) {
          const notes = await notesOfGroups(devices, await ownDevicesGroups(devices, true), true)
          const open = new Set(state.installations.map((item) => item.id).filter((id) => id !== installation))
          const named = new Set(notes.filter((note) => open.has(note.installation)).map((note) => note.address))
          leaves = (identifier) => !named.has(identifier)
        }
        for (const identity of state.identities) {
          if (sameIdentity(identity, own) || sameIdentity(identity, target)) continue
          if (leaves(identity.identifier.toLowerCase())) await client.removeAccount(keyOfRecovery, identity)
        }
      })
    },
    async erase() {
      closed = true
      if (retry) clearTimeout(retry)
      if (sweepTimer) clearTimeout(sweepTimer)
      await quietly(async () => {
        await stream?.end()
        await receiving
      })
      // The inbox's other phones and the people in its chats stop sending to this phone. Only the inbox's
      // recovery identity can revoke: this phone's identity until the move to a recovery key, which is not on the
      // phone after it, so then the installation stays without keys until the recovery key closes it. Without a
      // network this step is skipped: the keys and the database below go all the same.
      await quietly(async () => {
        const [state, own] = await Promise.all([client.inboxState(false), signer.identity()])
        if (sameIdentity(state.recoveryIdentity, own)) await client.revokeInstallations(signer, [client.installationId])
      })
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
      // The timers of the phone stand still in the background: what is left of a clean-up goes on now.
      cleanUpChats()
    },
    async disconnect() {
      closed = true
      if (retry) clearTimeout(retry)
      if (sweepTimer) clearTimeout(sweepTimer)
      try {
        await stream?.end()
        await receiving
      } finally {
        await client.end()
      }
    },
  }
}
