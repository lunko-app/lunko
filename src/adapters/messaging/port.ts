// Messaging Port & Group Space Metadata Schema:
// Defines conversation kinds (1:1 chat, closed group, channel, voice room), member roles (including
// the strictly scoped `admission_worker` for 24/7 Solana Pay admission), and versioned space metadata.

import type { ChatDevicesMemory, HeldTexts } from './new-devices'
import type { RevokedCleanupMemory } from './revoked-devices'

export const CONVERSATION_KINDS = ['chat', 'group', 'channel', 'room'] as const
export type ConversationKind = (typeof CONVERSATION_KINDS)[number]
export type SpaceConversationKind = Exclude<ConversationKind, 'chat'>

export const GROUP_MEMBER_ROLES = ['member', 'speaker', 'admin', 'superadmin', 'admission_worker'] as const
export type GroupMemberRole = (typeof GROUP_MEMBER_ROLES)[number]

export interface GroupRolePermissions {
  readonly scope: 'full_admin' | 'moderate_and_post' | 'speak_and_post' | 'participate' | 'add_remove_only'
  readonly canAddMembers: boolean
  readonly canRemoveMembers: boolean
  readonly canAuthorContent: boolean
  readonly canSpeakInRoom: boolean
  readonly canEditMetadata: boolean
  readonly canManageRoles: boolean
}

/**
 * Role capability matrix:
 * `admission_worker` is strictly `add_remove_only` so an attested TEE worker (or creator companion)
 * can admit paid Solana Pay subscribers and evict expired ones 24/7 while NEVER authoring content or
 * altering group metadata/roles.
 */
export const GROUP_ROLE_PERMISSIONS: Readonly<Record<GroupMemberRole, GroupRolePermissions>> = Object.freeze({
  admin: Object.freeze({
    canAddMembers: true,
    canAuthorContent: true,
    canEditMetadata: true,
    canManageRoles: false,
    canRemoveMembers: true,
    canSpeakInRoom: true,
    scope: 'moderate_and_post',
  }),
  admission_worker: Object.freeze({
    canAddMembers: true,
    canAuthorContent: false,
    canEditMetadata: false,
    canManageRoles: false,
    canRemoveMembers: true,
    canSpeakInRoom: false,
    scope: 'add_remove_only',
  }),
  member: Object.freeze({
    canAddMembers: false,
    canAuthorContent: true,
    canEditMetadata: false,
    canManageRoles: false,
    canRemoveMembers: false,
    canSpeakInRoom: false,
    scope: 'participate',
  }),
  speaker: Object.freeze({
    canAddMembers: false,
    canAuthorContent: true,
    canEditMetadata: false,
    canManageRoles: false,
    canRemoveMembers: false,
    canSpeakInRoom: true,
    scope: 'speak_and_post',
  }),
  superadmin: Object.freeze({
    canAddMembers: true,
    canAuthorContent: true,
    canEditMetadata: true,
    canManageRoles: true,
    canRemoveMembers: true,
    scope: 'full_admin',
    canSpeakInRoom: true,
  }),
})

export class RoleContentAuthoringForbiddenError extends Error {
  readonly code = 'ROLE_CONTENT_AUTHORING_FORBIDDEN' as const
  readonly role: GroupMemberRole
  readonly conversationKind: ConversationKind

  constructor(role: GroupMemberRole, conversationKind: ConversationKind) {
    super(`Role "${role}" is forbidden from authoring content in "${conversationKind}".`)
    this.name = 'RoleContentAuthoringForbiddenError'
    this.role = role
    this.conversationKind = conversationKind
  }
}

export function canRoleAuthorContent(role: GroupMemberRole, kind: ConversationKind): boolean {
  const perms = GROUP_ROLE_PERMISSIONS[role]
  if (!perms.canAuthorContent) return false
  if (kind === 'channel') {
    return role === 'admin' || role === 'superadmin' || role === 'speaker'
  }
  return true
}

export function assertRoleCanAuthorContent(role: GroupMemberRole, kind: ConversationKind): void {
  if (!canRoleAuthorContent(role, kind)) {
    throw new RoleContentAuthoringForbiddenError(role, kind)
  }
}

export const SPACE_ACCESS_POLICIES = [
  'invite_only',
  'seeker_sgt',
  'seeker_sgt_or_skr',
  'paid_solana_pay',
  'public',
] as const
export type SpaceAccessPolicy = (typeof SPACE_ACCESS_POLICIES)[number]

export type ChannelBroadcastTopology = 'single_mls' | 'sharded_mls_broadcast' | 'public_signed_feed'

export const MLS_GROUP_DEFAULT_MAX_MEMBERS = 250
export const MLS_GROUP_VERIFIED_SEEKER_MAX_MEMBERS = 500
export const MLS_SINGLE_CHANNEL_MAX_SUBSCRIBERS = 1000
export const MLS_BROADCAST_SHARD_SIZE = 250

export interface PaidSolanaPayConfig {
  /** Token mint base58 address or `'SOL'`. */
  readonly mint: string
  /** Positive integer amount in base units (lamports or token minor units). */
  readonly amount: string
  /** Billing period in days (e.g. 30), or `null` for one-time entry. */
  readonly periodDays: number | null
  /** Creator's own Solana wallet base58 address — direct non-custodial payout. */
  readonly creatorWallet: string
  /** Optional renewal grace window in hours (default 48h). */
  readonly graceHours?: number
}

export interface SeekerGateConfig {
  readonly requireUniqueSgtMint: true
  readonly refreshIntervalHours: number
}

export interface ChannelBroadcastConfig {
  readonly topology: ChannelBroadcastTopology
  readonly shardSize?: number
  readonly estimatedSubscribers?: number
}

/** Versioned `appData` metadata stored inside an XMTP MLS group (`v: 1`). */
export interface GroupSpaceMetadata {
  readonly v: 1
  readonly kind: SpaceConversationKind
  readonly title: string
  readonly description?: string
  readonly access: SpaceAccessPolicy
  /** "Нічого не виходить": disables export/forwarding and activates OS capture protection. */
  readonly nothingLeaves: boolean
  readonly maxMembers?: number
  readonly paid?: PaidSolanaPayConfig
  readonly seekerGate?: SeekerGateConfig
  readonly channelBroadcast?: ChannelBroadcastConfig
  readonly roles?: Readonly<Record<string, GroupMemberRole>>
}

const BASE58_SOLANA_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/
const POSITIVE_INT_STRING = /^[1-9][0-9]*$/
const HEX_INBOX_ID = /^[0-9a-f]{64}$/

export function selectChannelTopology(access: SpaceAccessPolicy, subscriberCount: number): ChannelBroadcastTopology {
  if (access === 'public') return 'public_signed_feed'
  return subscriberCount > MLS_SINGLE_CHANNEL_MAX_SUBSCRIBERS ? 'sharded_mls_broadcast' : 'single_mls'
}

export function publicSpaceDisclosureKind(metadata: GroupSpaceMetadata): 'public_channel' | 'open_room' | null {
  if (metadata.access !== 'public') return null
  if (metadata.kind === 'channel') return 'public_channel'
  if (metadata.kind === 'room') return 'open_room'
  return null
}

export function validateGroupSpaceMetadata(metadata: GroupSpaceMetadata): void {
  if (metadata.v !== 1) {
    throw new Error(`Unsupported GroupSpaceMetadata version: ${String((metadata as { v?: unknown }).v)}.`)
  }
  if (metadata.kind !== 'group' && metadata.kind !== 'channel' && metadata.kind !== 'room') {
    throw new Error(`Invalid space kind: ${String(metadata.kind)}.`)
  }
  const title = metadata.title.trim()
  if (!title || [...title].length > 80) {
    throw new Error('GroupSpaceMetadata title must be 1–80 characters.')
  }
  if (metadata.description !== undefined && [...metadata.description].length > 500) {
    throw new Error('GroupSpaceMetadata description must be at most 500 characters.')
  }
  if (!(SPACE_ACCESS_POLICIES as readonly string[]).includes(metadata.access)) {
    throw new Error(`Invalid SpaceAccessPolicy: ${String(metadata.access)}.`)
  }
  if (metadata.access === 'public') {
    if (metadata.kind === 'group') {
      throw new Error('Interactive groups cannot use "public" access; groups are invite/gate protected.')
    }
    if (metadata.nothingLeaves) {
      throw new Error('Public channels and open rooms cannot enable nothingLeaves protection.')
    }
  }

  if (metadata.maxMembers !== undefined) {
    const ceiling =
      metadata.kind === 'group'
        ? metadata.access === 'seeker_sgt' || metadata.access === 'seeker_sgt_or_skr'
          ? MLS_GROUP_VERIFIED_SEEKER_MAX_MEMBERS
          : MLS_GROUP_DEFAULT_MAX_MEMBERS
        : 100_000
    if (!Number.isInteger(metadata.maxMembers) || metadata.maxMembers < 2 || metadata.maxMembers > ceiling) {
      throw new Error(`maxMembers for "${metadata.kind}" (${metadata.access}) must be between 2 and ${ceiling}.`)
    }
  }

  if (metadata.access === 'paid_solana_pay') {
    if (!metadata.paid) {
      throw new Error('paid_solana_pay spaces require a paid pricing configuration.')
    }
    const { amount, creatorWallet, graceHours, mint, periodDays } = metadata.paid
    if (mint !== 'SOL' && !BASE58_SOLANA_ADDRESS.test(mint)) {
      throw new Error(`Invalid paid mint address "${mint}".`)
    }
    if (!BASE58_SOLANA_ADDRESS.test(creatorWallet)) {
      throw new Error(`Invalid paid creatorWallet address "${creatorWallet}".`)
    }
    if (!POSITIVE_INT_STRING.test(amount)) {
      throw new Error(`Paid amount must be a positive base-unit integer string, got "${amount}".`)
    }
    if (periodDays !== null && (!Number.isInteger(periodDays) || periodDays < 1 || periodDays > 365)) {
      throw new Error('Paid periodDays must be null (one-time) or an integer between 1 and 365.')
    }
    if (graceHours !== undefined && (!Number.isInteger(graceHours) || graceHours < 0 || graceHours > 168)) {
      throw new Error('Paid graceHours must be an integer between 0 and 168.')
    }
  } else if (metadata.paid !== undefined) {
    throw new Error(`paid configuration is only valid when access is "paid_solana_pay" (got "${metadata.access}").`)
  }

  if (metadata.seekerGate !== undefined) {
    if (metadata.access !== 'seeker_sgt' && metadata.access !== 'seeker_sgt_or_skr') {
      throw new Error('seekerGate configuration is only valid for Seeker-gated spaces.')
    }
    if (metadata.seekerGate.requireUniqueSgtMint !== true) {
      throw new Error('Seeker gate requires unique SGT mint anti-Sybil enforcement.')
    }
    if (
      !Number.isInteger(metadata.seekerGate.refreshIntervalHours) ||
      metadata.seekerGate.refreshIntervalHours < 1 ||
      metadata.seekerGate.refreshIntervalHours > 72
    ) {
      throw new Error('Seeker gate refreshIntervalHours must be between 1 and 72.')
    }
  }

  if (metadata.channelBroadcast !== undefined) {
    if (metadata.kind !== 'channel') {
      throw new Error('channelBroadcast configuration is valid only on "channel" spaces.')
    }
    const { estimatedSubscribers, shardSize, topology } = metadata.channelBroadcast
    if (metadata.access === 'public' && topology !== 'public_signed_feed') {
      throw new Error('Public channels must use "public_signed_feed" topology.')
    }
    if (metadata.access !== 'public' && topology === 'public_signed_feed') {
      throw new Error('Encrypted closed/paid channels cannot use "public_signed_feed" topology.')
    }
    if (
      topology === 'single_mls' &&
      estimatedSubscribers !== undefined &&
      estimatedSubscribers > MLS_SINGLE_CHANNEL_MAX_SUBSCRIBERS
    ) {
      throw new Error(
        `Channels above ${MLS_SINGLE_CHANNEL_MAX_SUBSCRIBERS} subscribers must use "sharded_mls_broadcast".`,
      )
    }
    if (topology === 'sharded_mls_broadcast') {
      const size = shardSize ?? MLS_BROADCAST_SHARD_SIZE
      if (!Number.isInteger(size) || size < 10 || size > MLS_GROUP_DEFAULT_MAX_MEMBERS) {
        throw new Error(`Sharded MLS broadcast shardSize must be between 10 and ${MLS_GROUP_DEFAULT_MAX_MEMBERS}.`)
      }
    }
  }

  if (metadata.roles !== undefined) {
    for (const [inboxId, role] of Object.entries(metadata.roles)) {
      if (!HEX_INBOX_ID.test(inboxId)) {
        throw new Error(`Invalid member inboxId "${inboxId}" in space roles.`)
      }
      if (!(GROUP_MEMBER_ROLES as readonly string[]).includes(role)) {
        throw new Error(`Invalid GroupMemberRole "${String(role)}" for inbox "${inboxId}".`)
      }
    }
  }
}

export function serializeGroupSpaceMetadata(metadata: GroupSpaceMetadata): string {
  validateGroupSpaceMetadata(metadata)
  const normalized: GroupSpaceMetadata = {
    ...metadata,
    title: metadata.title.trim(),
    ...(metadata.description !== undefined ? { description: metadata.description.trim() } : {}),
  }
  return JSON.stringify(normalized)
}

export function parseGroupSpaceMetadata(raw: string): GroupSpaceMetadata {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw new Error('Invalid GroupSpaceMetadata JSON.')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('GroupSpaceMetadata must be a JSON object.')
  }
  const obj = parsed as Record<string, unknown>
  if (obj.v !== 1) {
    throw new Error(`Unsupported GroupSpaceMetadata version: ${String(obj.v)}.`)
  }
  if (typeof obj.title !== 'string' || typeof obj.nothingLeaves !== 'boolean' || typeof obj.access !== 'string') {
    throw new Error('GroupSpaceMetadata is missing required fields (title, access, nothingLeaves).')
  }
  const metadata = obj as unknown as GroupSpaceMetadata
  validateGroupSpaceMetadata(metadata)
  return Object.freeze({
    ...metadata,
    title: metadata.title.trim(),
    ...(metadata.paid ? { paid: Object.freeze({ ...metadata.paid }) } : {}),
    ...(metadata.seekerGate ? { seekerGate: Object.freeze({ ...metadata.seekerGate }) } : {}),
    ...(metadata.channelBroadcast ? { channelBroadcast: Object.freeze({ ...metadata.channelBroadcast }) } : {}),
    ...(metadata.roles ? { roles: Object.freeze({ ...metadata.roles }) } : {}),
  })
}

export interface MessagingText {
  id: string
  /** The conversation the text belongs to; a report names it beside the message ids, nothing shows it. */
  conversationId: string
  /** Kind of conversation (`'chat'` for 1:1 DMs, `'group' | 'channel' | 'room'` for spaces). */
  conversationKind?: ConversationKind
  text: string
  senderInboxId: string
  /** The other person of the one-to-one chat this text belongs to; null in a group/channel/room. */
  peerInboxId: string | null
  fromMe: boolean
  sentAt: Date
  /**
   * A text of this person's that the server does not have yet: kept on the phone and on its way
   * (`sending`), or one the messaging library gave up on (`failed`). Unset once the server has it, and
   * on every text from someone else.
   */
  delivery?: 'sending' | 'failed'
  /**
   * A message of a kind LUNKO cannot show yet, sent from another app (a photo, a file, a payment action):
   * the chat shows one quiet line for it, and `text` is empty.
   */
  unsupported?: true
}

/** Where the next read of a chat's older texts starts. */
export interface OlderMark {
  /** Every text of the next read was sent at or before this moment (nanoseconds). */
  readonly beforeNs: bigint
  /** The messaging library's own mark of the last message it read; kept as it came. */
  readonly position?: unknown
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

export interface SpaceSummary {
  conversationId: string
  kind: SpaceConversationKind
  consent: ChatConsent
  metadata: GroupSpaceMetadata
  last: MessagingText | null
  createdAt: Date
  /** How many members the group has, when the network said so; never guessed. */
  memberCount?: number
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
  /**
   * Another device of the account left a note in the hidden group while the session was open. A device sees only
   * the notes sent after it joined the group, so this phone answers with its own note: that is how the other device
   * learns this one is there (the note marks what it has read), and both turn «Active».
   */
  onDeviceNote?(): void
  /**
   * The hidden text that tells a new device of the person who writes: it goes the plain way before a kept text when
   * the chat may not hold a device of its members yet (new-devices.ts). Null: a read receipt goes instead.
   */
  newDeviceHello?(peerInboxId: string): string | null
  /**
   * What the phone keeps for that check, per account: the devices each one-to-one chat holds, and a text taken off
   * the library for a moment so a stopped app loses none. Without it the check remembers for the run only, and such a
   * text lives in memory. `revoked`: the chats a revoked device still has to leave (revoked-devices.ts).
   */
  memoryOf?(inboxId: string): { devices: ChatDevicesMemory; held: HeldTexts; revoked: RevokedCleanupMemory }
}

/** The inbox's recovery identity: the key a recovery key gives the messaging network (util/recovery-keys.ts). */
export interface RecoveryIdentity {
  /** Its Ethereum address, lower case with 0x, as the app derived it: the library must read the same. */
  readonly address: string
  /** Its secp256k1 private key, handed only to the library's own signer, never kept. */
  readonly privateKey: Uint8Array
}

/** What the messaging network knows of the devices of this inbox. */
export interface InboxDevices {
  /** Its installations, one per device that opened it; this phone's is `own`. */
  readonly installations: readonly { id: string; createdAt: number | null; own: boolean }[]
  /** The recovery identity's address, lower case with 0x. */
  readonly recoveryAddress: string
  /** This phone's identity is still the recovery identity: an account of 1.1.1–1.2.0 that has not moved. */
  readonly recoveryIsThisPhone: boolean
}

/**
 * A device's note in the hidden group of the account's own devices: who it is in the messaging network and on Lunko
 * Edge, and which other devices' notes it has read. Edge knows no names; each device names itself here. A message
 * does not say which installation sent it, so each note is signed with the key of the installation it is about and
 * counts only when that key verifies it; the first such note binds the installation to its key and name, a later
 * one only says what it has read (devices-group.ts).
 */
export interface OwnDeviceNote {
  /** Its installation in the inbox. */
  readonly installation: string
  /** Its messaging identity's address, lower case with 0x. */
  readonly address: string
  /** Its device key's name on Edge (`k1_…`). */
  readonly subject: string
  /** The name it gives itself (the phone's model), at most 40 characters. */
  readonly name: string
  /** The installations whose notes it had read when it last wrote one. */
  readonly seen: readonly string[]
  /** When its first note was sent, ms. */
  readonly at: number
}

export interface MessagingSession {
  /** Register a signed wake route with the message server, never the phone token. */
  enableWake?(url: string, signingKey: Uint8Array): Promise<void>
  disableWake?(): Promise<void>
  readonly inboxId: string
  /** Opens (or reuses) the direct conversation with `peerInboxId`, sends `text` and returns its id. */
  sendText(peerInboxId: string, text: string): Promise<string>
  /**
   * Keeps `text` in the encrypted database of the phone as a text of the chat with `peerInboxId` that is
   * not sent yet, and returns its id. It survives the app being closed; `publishText` sends it.
   */
  prepareText?(peerInboxId: string, text: string): Promise<string>
  /**
   * Sends a text `prepareText` kept; resolves with the text as the phone keeps it once the server has it. Before a new
   * device of the chat the text is kept again under a new id (new-devices.ts): `keptAgain` hears it at once, even when
   * the send then fails, and the text goes on under that id.
   */
  publishText?(peerInboxId: string, id: string, keptAgain?: (id: string) => void): Promise<MessagingText | null>
  /**
   * Takes back a text of mine from the chat with `peerInboxId`: one the server does not have yet is
   * cancelled on this phone and nothing goes out. It fails for one `publishText` was asked to send in
   * this run of the app, even after that failed: the library keeps it on its way and sends it once it
   * can. For one the server has, the library only queues a deletion that
   * goes out with the chat's next message; the other person's app may still show the text.
   */
  deleteText?(peerInboxId: string, id: string): Promise<void>
  /**
   * The texts of mine the phone keeps but the server does not have, in every one-to-one chat: kept and
   * not sent yet (`delivery: 'sending'`), or given up on by the library (`'failed'`). Oldest first.
   */
  unsentTexts?(): Promise<MessagingText[]>
  /**
   * The latest texts of the direct conversation with `peerInboxId`, oldest first, after a sync;
   * with `local`, at once from the phone's copy (without a network a sync waits a long time).
   */
  history(peerInboxId: string, limit?: number, local?: boolean): Promise<MessagingText[]>
  /**
   * Older texts of the direct conversation with `peerInboxId`, from the phone's copy, oldest first, `limit`
   * messages at a time (receipts and reactions count). The first read takes what was sent before
   * `from.beforeNs`; each next one goes on from the mark the last read gave, as the messaging library pages
   * its history, so nothing is skipped. `next` is null when nothing is older. Not on the computer yet.
   */
  olderHistory?(
    peerInboxId: string,
    from: OlderMark,
    limit?: number,
  ): Promise<{ texts: MessagingText[]; next: OlderMark | null }>
  /** One-to-one chats with their newest text, newest first, after a sync; with `local`, from the phone's copy. */
  chats(local?: boolean): Promise<ChatSummary[]>
  /**
   * Group, channel and room spaces the person accepted on this account. A group someone else added
   * them to is left out until it is accepted, as a first message from a stranger is.
   */
  spaces?(local?: boolean): Promise<SpaceSummary[]>
  /** Creates a new group, channel or room space with validated `GroupSpaceMetadata`. */
  createSpace?(memberInboxIds: readonly string[], metadata: GroupSpaceMetadata): Promise<string>
  /** Reads the latest texts of a group, channel or room space, oldest first. */
  spaceHistory?(conversationId: string, limit?: number, local?: boolean): Promise<MessagingText[]>
  /** Sends a text into a group, channel or room space after verifying member role authoring rights. */
  sendSpaceText?(conversationId: string, text: string, fallbackRole?: GroupMemberRole): Promise<string>
  /** The consent of the chat with `peerInboxId`; `unknown` when there is no chat yet. */
  consentOf(peerInboxId: string): Promise<ChatConsent>
  /** Accepts (`allowed`) or hides (`denied`) the chat with `peerInboxId`. */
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
  /**
   * The app went to the background: the live reader stops, so nothing is fetched while nobody looks.
   * The session stays open; `resume` starts the reader again, and a sync then brings what came meanwhile.
   */
  pause?(): void
  resume?(): void
  /** The inbox's installations and its recovery identity, read from the network. */
  inboxDevices?(): Promise<InboxDevices>
  /**
   * The move from a code of 1.1.1–1.2.0: the recovery key's identity joins the inbox, then becomes its
   * recovery identity, signed by this phone's identity, the recovery identity until then (in the other order
   * the network refuses). Done again after a break, it does only what is left.
   */
  adoptRecoveryIdentity?(recovery: RecoveryIdentity): Promise<void>
  /**
   * With the recovery key: every other installation of the inbox is revoked, and every identity but this
   * phone's and the recovery key's leaves it. A revoked device still reads for a few seconds (the window W).
   */
  revokeOtherDevices?(recovery: RecoveryIdentity): Promise<void>
  /** Replaces the recovery identity: the new one joins and becomes the recovery identity, the old one leaves. */
  replaceRecoveryIdentity?(from: RecoveryIdentity, to: RecoveryIdentity): Promise<void>
  /** The latest note of each of the account's devices, from the hidden group of own devices; this phone's included. */
  ownDevices?(): Promise<OwnDeviceNote[]>
  /**
   * Leaves this phone's note in the hidden group (made when the account has none), marking the other devices' notes
   * it has read; nothing is sent when the note would say what the last one said.
   */
  announceDevice?(note: { subject: string; name: string }): Promise<void>
  /**
   * Starts adding a new device's messaging identity (`address`, from its QR) to this inbox: the text the new device
   * signs, and `finish`, which applies its signature (hex).
   */
  linkDevice?(address: string): Promise<{ text: string; finish(signatureHex: string): Promise<void> }>
  /**
   * With the recovery key: one device's installation (when it has one) leaves the inbox, and its identity. A device
   * whose identity no note names takes every identity no other open device's note names with it. Within W this phone
   * also takes it out of every accepted chat, with a message nothing shows (revoked-devices.ts).
   */
  revokeDevice?(
    recovery: RecoveryIdentity,
    device: { installation: string | null; address: string | null },
  ): Promise<void>
}
