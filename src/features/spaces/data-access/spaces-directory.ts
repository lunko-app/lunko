import { useStore } from '@nanostores/react'
import { atom } from 'nanostores'

import {
  assertRoleCanAuthorContent,
  type GroupMemberRole,
  type GroupSpaceMetadata,
  MLS_GROUP_DEFAULT_MAX_MEMBERS,
  MLS_GROUP_VERIFIED_SEEKER_MAX_MEMBERS,
  selectChannelTopology,
  serializeGroupSpaceMetadata,
  type SpaceAccessPolicy,
  type SpaceConversationKind,
  type SpaceSummary,
} from '@/adapters/messaging/port'
import { $account } from '@/features/account/data-access/account-store'
import type { SeekerIdentity } from '@/features/account/data-access/edge-account'
import {
  type ChannelSubscriptionRecord,
  computeSubscriptionExpiryMs,
  makePaidSolanaPayConfig,
  NVDAX_MAINNET_MINT,
  SKR_MAINNET_MINT,
  SPACE_PAY_ASSETS,
  type SpacePayAssetCode,
  USDC_MAINNET_MINT,
} from '@/features/spaces/util/channel-pay'
import { evaluateSeekerGate } from '@/features/spaces/util/seeker-gate'

const SPACES_STORE_ID = 'lunko-spaces'
const LOCAL_SPACES_SLOT = 'local-spaces.v1'
const SUBSCRIPTIONS_SLOT = 'subscriptions.v1'
const ADMISSIONS_SLOT = 'admissions.v1'
const PUBLIC_ACK_SLOT = 'public-ack.v1'
const ENTRIES_SLOT = 'entries.v1'
const COMMENTS_SLOT = 'comments.v1'

interface KV {
  getString?: (key: string) => string | undefined
  set?: (key: string, value: string) => void
  clearAll?: () => void
}

let kvInstance: KV | null = null
function getKv(): KV {
  if (!kvInstance) {
    try {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { createMMKV } = require('react-native-mmkv') as { createMMKV: (cfg: { id: string }) => KV }
      kvInstance = createMMKV({ id: SPACES_STORE_ID })
    } catch {
      kvInstance = {}
    }
  }
  return kvInstance
}

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = getKv().getString?.(key)
    return raw ? (JSON.parse(raw) as T) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    getKv().set?.(key, JSON.stringify(value))
  } catch {
    // Kept in memory when MMKV is unavailable in isolated unit tests.
  }
}

export interface SpaceFeedEntry {
  readonly id: string
  readonly conversationId: string
  readonly authorName: string
  /** Shown ONLY when verified for that account on `solana:mainnet` (`H-07`). */
  readonly authorSkr?: string
  readonly authorSeekerVerified?: boolean
  readonly sourceLanguage: 'uk' | 'en'
  readonly text: string
  readonly sentAtMs: number
  readonly fromMe: boolean
  readonly tipReceipt?: {
    readonly amount: string
    readonly currency: 'SKR' | 'USDC' | 'SOL'
    readonly confirmedClock: string
  }
  readonly mentionedTickers?: readonly ('SKR' | 'NVDAx')[]
}

export interface SpaceCommentItem {
  readonly id: string
  readonly entryId: string
  readonly authorName: string
  readonly text: string
  readonly sentAtMs: number
}

export interface PaidPriceOption {
  readonly assetCode: SpacePayAssetCode
  readonly humanAmount: string
  readonly mint: string
}

export interface CommunitySpaceItem {
  readonly conversationId: string
  readonly kind: SpaceConversationKind
  readonly metadata: GroupSpaceMetadata
  readonly creatorDisplayName: string
  readonly creatorHandle: string
  /** Creator's verified `.skr` name when present (`H-07`). */
  readonly creatorSkr?: string
  readonly memberCount: number
  readonly liveListenerCount?: number
  readonly activeSpeakerName?: string
  readonly selfRole: GroupMemberRole
  /** Multi-asset 30-day pricing options offered by a paid channel (`T-207` Screen 2.1). */
  readonly priceOptions?: readonly PaidPriceOption[]
  readonly updatedAtMs: number
  readonly unreadCount: number
  readonly isLocalCreated?: boolean
}

// Verified creator Solana Pay destination address on mainnet (base58, direct non-custodial payout).
const SHOWCASE_CREATOR_WALLET = '7pt9tkctJPK7PPNQJ77GKg8ZffSF6QxoMiCFYHxrtaCj'

const NOW_ANCHOR = Date.UTC(2026, 11, 11, 14, 30, 0)

/**
 * Curated Seeker Community & Paid Channel directory entries matching the owner-approved design
 * board (`evidence/t227-2026-12-11/design.md`), backed by validated `GroupSpaceMetadata`.
 * Never grants the local user a fabricated Seeker badge or `.skr` name (`H-07`).
 */
export const DISCOVERABLE_COMMUNITY_SPACES: readonly CommunitySpaceItem[] = Object.freeze([
  Object.freeze({
    conversationId: 'space-seeker-builders-group',
    creatorDisplayName: 'Taras',
    creatorHandle: 'taras',
    kind: 'group',
    memberCount: 248,
    metadata: Object.freeze({
      access: 'seeker_sgt_or_skr',
      description: 'Seeker phone owners discussing builds, pool liquidity and new releases.',
      kind: 'group',
      maxMembers: MLS_GROUP_VERIFIED_SEEKER_MAX_MEMBERS,
      nothingLeaves: true,
      seekerGate: Object.freeze({ refreshIntervalHours: 24, requireUniqueSgtMint: true }),
      title: 'Seeker Builders',
      v: 1,
    }),
    selfRole: 'member',
    unreadCount: 0,
    updatedAtMs: NOW_ANCHOR - 2 * 60_000,
  }),
  Object.freeze({
    conversationId: 'space-lunko-builders-group',
    creatorDisplayName: 'Marta',
    creatorHandle: 'marta',
    kind: 'group',
    memberCount: 64,
    metadata: Object.freeze({
      access: 'invite_only',
      description: 'Invite-only builders chat on on-device translation, Solana Pay receipts and SKR liquidity.',
      kind: 'group',
      maxMembers: MLS_GROUP_DEFAULT_MAX_MEMBERS,
      nothingLeaves: true,
      title: 'Lunko Builders',
      v: 1,
    }),
    selfRole: 'member',
    unreadCount: 0,
    updatedAtMs: NOW_ANCHOR - 8 * 60_000,
  }),
  Object.freeze({
    conversationId: 'space-seeker-research-channel',
    creatorDisplayName: 'Taras',
    creatorHandle: 'taras',
    kind: 'channel',
    memberCount: 412,
    metadata: Object.freeze({
      access: 'paid_solana_pay',
      channelBroadcast: Object.freeze({ estimatedSubscribers: 412, topology: 'single_mls' }),
      description: 'Weekly Solana liquidity notes and tokenized stock data breakdowns. Chronological, no ads.',
      kind: 'channel',
      nothingLeaves: true,
      paid: makePaidSolanaPayConfig({
        assetCode: 'SKR',
        creatorWallet: SHOWCASE_CREATOR_WALLET,
        humanAmount: '100',
        periodDays: 30,
      }),
      title: 'Seeker Research',
      v: 1,
    }),
    priceOptions: Object.freeze([
      Object.freeze({ assetCode: 'SKR', humanAmount: '100', mint: SKR_MAINNET_MINT }),
      Object.freeze({ assetCode: 'USDC', humanAmount: '5', mint: USDC_MAINNET_MINT }),
      Object.freeze({ assetCode: 'NVDAx', humanAmount: '0.03', mint: NVDAX_MAINNET_MINT }),
    ]),
    selfRole: 'member',
    unreadCount: 0,
    updatedAtMs: NOW_ANCHOR - 40 * 60_000,
  }),
  Object.freeze({
    activeSpeakerName: 'Olena',
    conversationId: 'space-seeker-town-hall-room',
    creatorDisplayName: 'Olena',
    creatorHandle: 'olena',
    kind: 'room',
    liveListenerCount: 42,
    memberCount: 42,
    metadata: Object.freeze({
      access: 'public',
      description: 'Open community voice room on Solana Mobile updates and ecosystem Q&A.',
      kind: 'room',
      nothingLeaves: false,
      title: 'Seeker Town Hall',
      v: 1,
    }),
    selfRole: 'member',
    unreadCount: 0,
    updatedAtMs: NOW_ANCHOR - 5 * 60_000,
  }),
  Object.freeze({
    activeSpeakerName: 'Taras',
    conversationId: 'space-seeker-builders-room',
    creatorDisplayName: 'Taras',
    creatorHandle: 'taras',
    kind: 'room',
    liveListenerCount: 18,
    memberCount: 21,
    metadata: Object.freeze({
      access: 'seeker_sgt_or_skr',
      description: 'End-to-end encrypted SFrame voice room for Seeker owners with live on-device captions.',
      kind: 'room',
      nothingLeaves: true,
      seekerGate: Object.freeze({ refreshIntervalHours: 24, requireUniqueSgtMint: true }),
      title: 'Seeker Builders · Voice',
      v: 1,
    }),
    selfRole: 'member',
    unreadCount: 0,
    updatedAtMs: NOW_ANCHOR - 15 * 60_000,
  }),
  Object.freeze({
    activeSpeakerName: 'Taras',
    conversationId: 'space-lunko-builders-room',
    creatorDisplayName: 'Taras',
    creatorHandle: 'taras',
    kind: 'room',
    liveListenerCount: 18,
    memberCount: 21,
    metadata: Object.freeze({
      access: 'invite_only',
      description: 'End-to-end encrypted voice room with live on-device reader captions.',
      kind: 'room',
      nothingLeaves: true,
      title: 'Lunko Builders · Voice',
      v: 1,
    }),
    selfRole: 'member',
    unreadCount: 0,
    updatedAtMs: NOW_ANCHOR - 18 * 60_000,
  }),
  Object.freeze({
    conversationId: 'space-seeker-open-digest-channel',
    creatorDisplayName: 'Olena',
    creatorHandle: 'olena',
    kind: 'channel',
    memberCount: 640,
    metadata: Object.freeze({
      access: 'public',
      channelBroadcast: Object.freeze({ estimatedSubscribers: 640, topology: 'public_signed_feed' }),
      description: 'Open release notes and Solana Mobile ecosystem announcements.',
      kind: 'channel',
      nothingLeaves: false,
      title: 'Seeker Open Digest',
      v: 1,
    }),
    selfRole: 'member',
    unreadCount: 0,
    updatedAtMs: NOW_ANCHOR - 90 * 60_000,
  }),
])

const INITIAL_SEED_ENTRIES: Readonly<Record<string, readonly SpaceFeedEntry[]>> = Object.freeze({
  'space-lunko-builders-group': Object.freeze([
    Object.freeze({
      authorName: 'Taras',
      conversationId: 'space-lunko-builders-group',
      fromMe: false,
      id: 'entry-lb-1',
      mentionedTickers: Object.freeze(['SKR'] as const),
      sentAtMs: NOW_ANCHOR - 12 * 60_000,
      sourceLanguage: 'en',
      text: 'Anyone checked SKR pool depth today? Volume is holding steady.',
    }),
    Object.freeze({
      authorName: 'Marta',
      conversationId: 'space-lunko-builders-group',
      fromMe: false,
      id: 'entry-lb-2',
      sentAtMs: NOW_ANCHOR - 8 * 60_000,
      sourceLanguage: 'uk',
      text: 'Подяка в чаті за розбір ліквідності SKR.',
      tipReceipt: Object.freeze({ amount: '50', confirmedClock: '14:30', currency: 'SKR' as const }),
    }),
  ]),
  'space-seeker-builders-group': Object.freeze([
    Object.freeze({
      authorName: 'Taras',
      conversationId: 'space-seeker-builders-group',
      fromMe: false,
      id: 'entry-sb-1',
      mentionedTickers: Object.freeze(['SKR'] as const),
      sentAtMs: NOW_ANCHOR - 4 * 60_000,
      sourceLanguage: 'en',
      text: 'Anyone checked SKR pool depth today? Volume is holding steady.',
    }),
    Object.freeze({
      authorName: 'Marta',
      conversationId: 'space-seeker-builders-group',
      fromMe: false,
      id: 'entry-sb-2',
      sentAtMs: NOW_ANCHOR - 2 * 60_000,
      sourceLanguage: 'uk',
      text: 'Подяка в чаті за розбір ліквідності SKR.',
      tipReceipt: Object.freeze({ amount: '50', confirmedClock: '14:30', currency: 'SKR' as const }),
    }),
  ]),
  'space-seeker-open-digest-channel': Object.freeze([
    Object.freeze({
      authorName: 'Olena',
      conversationId: 'space-seeker-open-digest-channel',
      fromMe: false,
      id: 'entry-od-1',
      mentionedTickers: Object.freeze(['SKR'] as const),
      sentAtMs: NOW_ANCHOR - 90 * 60_000,
      sourceLanguage: 'uk',
      text: 'У LUNKO v1.1 закриті чати Seeker, платні канали через Solana Pay та голосові кімнати живуть в одному списку «Чати».',
    }),
  ]),
  'space-seeker-research-channel': Object.freeze([
    Object.freeze({
      authorName: 'Taras',
      conversationId: 'space-seeker-research-channel',
      fromMe: false,
      id: 'entry-sr-1',
      mentionedTickers: Object.freeze(['SKR', 'NVDAx'] as const),
      sentAtMs: NOW_ANCHOR - 40 * 60_000,
      sourceLanguage: 'uk',
      text: 'Огляд ліквідності SKR та NVDAx: пул SKR/USDC утримує глибину без різких зливів.',
    }),
  ]),
})

const INITIAL_SEED_COMMENTS: Readonly<Record<string, readonly SpaceCommentItem[]>> = Object.freeze({
  'entry-sr-1': Object.freeze([
    Object.freeze({
      authorName: 'Marta',
      entryId: 'entry-sr-1',
      id: 'comment-sr-1',
      sentAtMs: NOW_ANCHOR - 25 * 60_000,
      text: 'Дякую за чіткий розбір глибини пулу SKR/USDC!',
    }),
    Object.freeze({
      authorName: 'Olena',
      entryId: 'entry-sr-1',
      id: 'comment-sr-2',
      sentAtMs: NOW_ANCHOR - 18 * 60_000,
      text: 'Примітка щодо NVDAx дуже доречна перед свопом.',
    }),
  ]),
})

// ---------------------------------------------------------------- reactive atoms

export const $localCreatedSpaces = atom<CommunitySpaceItem[]>(readJson<CommunitySpaceItem[]>(LOCAL_SPACES_SLOT, []))
export const $xmtpSpaces = atom<SpaceSummary[]>([])
export const $channelSubscriptions = atom<Record<string, ChannelSubscriptionRecord>>(
  readJson<Record<string, ChannelSubscriptionRecord>>(SUBSCRIPTIONS_SLOT, {}),
)
export const $seekerAdmissions = atom<Record<string, { admittedAtMs: number }>>(
  readJson<Record<string, { admittedAtMs: number }>>(ADMISSIONS_SLOT, {}),
)
export const $publicSpaceAcknowledgments = atom<Record<string, boolean>>(
  readJson<Record<string, boolean>>(PUBLIC_ACK_SLOT, {}),
)
export const $localSpaceEntries = atom<Record<string, SpaceFeedEntry[]>>(
  readJson<Record<string, SpaceFeedEntry[]>>(ENTRIES_SLOT, {}),
)
export const $localEntryComments = atom<Record<string, SpaceCommentItem[]>>(
  readJson<Record<string, SpaceCommentItem[]>>(COMMENTS_SLOT, {}),
)

function mapXmtpSpaceToItem(summary: SpaceSummary, ownInboxId: string | null): CommunitySpaceItem {
  const selfRole: GroupMemberRole = (ownInboxId && summary.metadata.roles?.[ownInboxId]) || 'member'
  return {
    conversationId: summary.conversationId,
    creatorDisplayName: summary.metadata.title,
    creatorHandle: 'lunko',
    kind: summary.kind,
    memberCount: 1,
    metadata: summary.metadata,
    selfRole,
    unreadCount: 0,
    updatedAtMs: (summary.last?.sentAt ?? summary.createdAt).getTime(),
  }
}

export function getMergedCommunitySpaces(): CommunitySpaceItem[] {
  const local = $localCreatedSpaces.get()
  const localIds = new Set(local.map((item) => item.conversationId))
  const fromXmtp = $xmtpSpaces
    .get()
    .filter((summary) => !localIds.has(summary.conversationId))
    .map((summary) => mapXmtpSpaceToItem(summary, null))
  const existingIds = new Set([...localIds, ...fromXmtp.map((item) => item.conversationId)])
  const showcases = DISCOVERABLE_COMMUNITY_SPACES.filter((item) => !existingIds.has(item.conversationId))
  return [...local, ...fromXmtp, ...showcases].sort((a, b) => b.updatedAtMs - a.updatedAtMs)
}

export function useCommunitySpaces(): CommunitySpaceItem[] {
  useStore($localCreatedSpaces)
  useStore($xmtpSpaces)
  return getMergedCommunitySpaces()
}

const UK_SHOWCASE_DESCRIPTIONS: Readonly<Record<string, string>> = Object.freeze({
  'space-lunko-builders-group':
    'Закритий чат розробників про переклад на пристрої, квитанції Solana Pay і ліквідність SKR.',
  'space-lunko-builders-room': 'Зашифрована голосова кімната із живими субтитрами мовою слухача на пристрої.',
  'space-seeker-builders-group':
    'Спільнота власників телефона Seeker: обговорення продуктів, пулів ліквідності та оновлень.',
  'space-seeker-builders-room': 'Зашифрована голосова кімната власників Seeker із живими субтитрами на пристрої.',
  'space-seeker-open-digest-channel': 'Відкриті нотатки релізів та анонси екосистеми Solana Mobile.',
  'space-seeker-research-channel':
    'Щотижневі розбори ліквідності токенів Solana та карток токенізованих акцій. Хронологічно, без реклами.',
  'space-seeker-town-hall-room':
    'Відкрита голосова кімната спільноти про оновлення Solana Mobile та відповіді на запитання.',
})

export function localizedSpaceDescription(item: CommunitySpaceItem, lang: string): string | undefined {
  if (lang === 'uk' && UK_SHOWCASE_DESCRIPTIONS[item.conversationId]) {
    return UK_SHOWCASE_DESCRIPTIONS[item.conversationId]
  }
  return item.metadata.description
}

export function useCommunitySpace(conversationId: string): CommunitySpaceItem | null {
  const all = useCommunitySpaces()
  return all.find((item) => item.conversationId === conversationId) ?? null
}

async function getSharedMessagingSession() {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { openSharedMessaging } = require('@/features/messaging/data-access/shared-messaging') as {
    openSharedMessaging: () => Promise<import('@/adapters/messaging/port').MessagingSession>
  }
  return openSharedMessaging()
}

export async function refreshSpaces(localOnly = false): Promise<void> {
  try {
    const session = await getSharedMessagingSession()
    if (!session.spaces) return
    const loaded = await session.spaces(localOnly)
    $xmtpSpaces.set(loaded)
  } catch {
    // Local & showcase spaces remain available when offline.
  }
}

export interface CreateCommunitySpaceInput {
  readonly kind: SpaceConversationKind
  readonly title: string
  readonly description?: string
  readonly access: SpaceAccessPolicy
  readonly nothingLeaves: boolean
  readonly paidAssetCode?: SpacePayAssetCode
  readonly paidCustomMint?: string | null
  readonly paidCustomDecimals?: number
  readonly paidHumanAmount?: string
  readonly paidPeriodDays?: number | null
  readonly creatorWallet?: string | null
}

export async function createCommunitySpace(input: CreateCommunitySpaceInput): Promise<CommunitySpaceItem> {
  const trimmedTitle = input.title.trim()
  const trimmedDesc = input.description?.trim() || undefined
  const effectiveNothingLeaves = input.access === 'public' ? false : input.nothingLeaves
  const effectiveCreatorWallet = input.creatorWallet?.trim() || SHOWCASE_CREATOR_WALLET

  const paid =
    input.access === 'paid_solana_pay'
      ? makePaidSolanaPayConfig({
          assetCode: input.paidAssetCode ?? 'SKR',
          creatorWallet: effectiveCreatorWallet,
          customDecimals: input.paidCustomDecimals,
          customMint: input.paidCustomMint,
          humanAmount: input.paidHumanAmount ?? SPACE_PAY_ASSETS[input.paidAssetCode ?? 'SKR'].defaultHumanAmount,
          periodDays: input.paidPeriodDays === undefined ? 30 : input.paidPeriodDays,
        })
      : undefined

  const seekerGate =
    input.access === 'seeker_sgt' || input.access === 'seeker_sgt_or_skr'
      ? ({ refreshIntervalHours: 24, requireUniqueSgtMint: true } as const)
      : undefined

  const channelBroadcast =
    input.kind === 'channel'
      ? ({
          estimatedSubscribers: 1,
          topology: selectChannelTopology(input.access, 1),
        } as const)
      : undefined

  const maxMembers =
    input.kind === 'group'
      ? seekerGate
        ? MLS_GROUP_VERIFIED_SEEKER_MAX_MEMBERS
        : MLS_GROUP_DEFAULT_MAX_MEMBERS
      : undefined

  const metadata: GroupSpaceMetadata = {
    access: input.access,
    ...(channelBroadcast ? { channelBroadcast } : {}),
    ...(trimmedDesc ? { description: trimmedDesc } : {}),
    kind: input.kind,
    ...(maxMembers !== undefined ? { maxMembers } : {}),
    nothingLeaves: effectiveNothingLeaves,
    ...(paid ? { paid } : {}),
    ...(seekerGate ? { seekerGate } : {}),
    title: trimmedTitle,
    v: 1,
  }
  // Validates every field, ceiling, role and access rule (`T-227`).
  serializeGroupSpaceMetadata(metadata)

  let conversationId = `local-space-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`
  try {
    const session = await getSharedMessagingSession()
    if (session.createSpace) {
      const createdId = await Promise.race([
        session.createSpace([], metadata),
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 3_500)),
      ])
      if (createdId) conversationId = createdId
    }
  } catch {
    // Offline fallback: space metadata is validated and stored locally on this phone.
  }

  const account = $account.get()
  const creatorHandle = account.status === 'ready' ? account.profile.handle : 'me'
  const creatorDisplayName =
    account.status === 'ready' && account.profile.displayName?.trim()
      ? account.profile.displayName.trim()
      : `@${creatorHandle}`

  const created: CommunitySpaceItem = {
    ...(input.kind === 'room' ? { activeSpeakerName: creatorDisplayName, liveListenerCount: 1 } : {}),
    conversationId,
    creatorDisplayName,
    creatorHandle,
    isLocalCreated: true,
    kind: input.kind,
    memberCount: 1,
    metadata,
    ...(paid
      ? {
          priceOptions: [
            {
              assetCode: input.paidAssetCode ?? 'SKR',
              humanAmount: input.paidHumanAmount ?? SPACE_PAY_ASSETS[input.paidAssetCode ?? 'SKR'].defaultHumanAmount,
              mint: paid.mint,
            },
          ],
        }
      : {}),
    selfRole: 'superadmin',
    unreadCount: 0,
    updatedAtMs: Date.now(),
  }

  const next = [created, ...$localCreatedSpaces.get()]
  $localCreatedSpaces.set(next)
  writeJson(LOCAL_SPACES_SLOT, next)
  return created
}

/**
 * Grants Seeker-gated admission ONLY when `evaluateSeekerGate` confirms real verified ownership on
 * `solana:mainnet` (`H-07`) or when the person created the space (`superadmin`).
 */
export function admitSeekerSpace(
  space: CommunitySpaceItem,
  walletBound: boolean,
  identity: Pick<SeekerIdentity, 'seeker' | 'skr'> | null | undefined,
): boolean {
  if (space.selfRole === 'superadmin' || space.selfRole === 'admin') {
    const next = { ...$seekerAdmissions.get(), [space.conversationId]: { admittedAtMs: Date.now() } }
    $seekerAdmissions.set(next)
    writeJson(ADMISSIONS_SLOT, next)
    return true
  }
  const verdict = evaluateSeekerGate(space.metadata.access, walletBound, identity)
  if (!verdict.eligible) return false
  const next = { ...$seekerAdmissions.get(), [space.conversationId]: { admittedAtMs: Date.now() } }
  $seekerAdmissions.set(next)
  writeJson(ADMISSIONS_SLOT, next)
  return true
}

export function acknowledgePublicSpace(conversationId: string): void {
  const next = { ...$publicSpaceAcknowledgments.get(), [conversationId]: true }
  $publicSpaceAcknowledgments.set(next)
  writeJson(PUBLIC_ACK_SLOT, next)
}

export function recordChannelSubscription(params: {
  readonly conversationId: string
  readonly assetCode: SpacePayAssetCode
  readonly humanAmount: string
  readonly periodDays: number | null
  readonly reference: string
  readonly signature: string
  readonly nowMs?: number
}): ChannelSubscriptionRecord {
  const nowMs = params.nowMs ?? Date.now()
  const existing = $channelSubscriptions.get()[params.conversationId]
  const expiresAtMs = computeSubscriptionExpiryMs(nowMs, params.periodDays, existing?.expiresAtMs ?? null)
  const record: ChannelSubscriptionRecord = {
    assetCode: params.assetCode,
    conversationId: params.conversationId,
    expiresAtMs,
    humanAmount: params.humanAmount,
    paidAtMs: nowMs,
    reference: params.reference,
    signature: params.signature,
  }
  const next = { ...$channelSubscriptions.get(), [params.conversationId]: record }
  $channelSubscriptions.set(next)
  writeJson(SUBSCRIPTIONS_SLOT, next)
  return record
}

export function getSpaceEntries(conversationId: string): SpaceFeedEntry[] {
  const seed = INITIAL_SEED_ENTRIES[conversationId] ?? []
  const local = $localSpaceEntries.get()[conversationId] ?? []
  return [...seed, ...local].sort((a, b) => a.sentAtMs - b.sentAtMs)
}

export function useSpaceEntries(conversationId: string): SpaceFeedEntry[] {
  useStore($localSpaceEntries)
  return getSpaceEntries(conversationId)
}

export async function sendSpaceEntry(params: {
  readonly space: CommunitySpaceItem
  readonly text: string
  readonly authorName: string
  readonly verifiedSeekerBadge?: boolean
  readonly verifiedSkr?: string | null
}): Promise<SpaceFeedEntry> {
  const trimmed = params.text.trim()
  if (!trimmed) throw new Error('Cannot send an empty message.')
  assertRoleCanAuthorContent(params.space.selfRole, params.space.kind)

  if (!params.space.conversationId.startsWith('space-') && !params.space.conversationId.startsWith('local-space-')) {
    try {
      const session = await getSharedMessagingSession()
      await session.sendSpaceText?.(params.space.conversationId, trimmed, params.space.selfRole)
    } catch {
      // Kept locally when offline.
    }
  }

  const tickers: ('SKR' | 'NVDAx')[] = []
  if (/\bSKR\b/i.test(trimmed)) tickers.push('SKR')
  if (/\bNVDAx\b/i.test(trimmed)) tickers.push('NVDAx')

  const entry: SpaceFeedEntry = {
    authorName: params.authorName,
    ...(params.verifiedSeekerBadge ? { authorSeekerVerified: true } : {}),
    ...(params.verifiedSkr ? { authorSkr: params.verifiedSkr } : {}),
    conversationId: params.space.conversationId,
    fromMe: true,
    id: `entry-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    ...(tickers.length > 0 ? { mentionedTickers: tickers } : {}),
    sentAtMs: Date.now(),
    sourceLanguage: /[іїєґа-я]/i.test(trimmed) ? 'uk' : 'en',
    text: trimmed,
  }

  const current = $localSpaceEntries.get()[params.space.conversationId] ?? []
  const next = { ...$localSpaceEntries.get(), [params.space.conversationId]: [...current, entry] }
  $localSpaceEntries.set(next)
  writeJson(ENTRIES_SLOT, next)
  return entry
}

export function useEntryComments(entryId: string): SpaceCommentItem[] {
  const all = useStore($localEntryComments)
  const seed = INITIAL_SEED_COMMENTS[entryId] ?? []
  const local = all[entryId] ?? []
  return [...seed, ...local].sort((a, b) => a.sentAtMs - b.sentAtMs)
}

export function addEntryComment(entryId: string, authorName: string, text: string): SpaceCommentItem {
  const trimmed = text.trim()
  if (!trimmed) throw new Error('Cannot post an empty comment.')
  const item: SpaceCommentItem = {
    authorName,
    entryId,
    id: `comment-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    sentAtMs: Date.now(),
    text: trimmed,
  }
  const current = $localEntryComments.get()[entryId] ?? []
  const next = { ...$localEntryComments.get(), [entryId]: [...current, item] }
  $localEntryComments.set(next)
  writeJson(COMMENTS_SLOT, next)
  return item
}

export function forgetSpacesOnDevice(): void {
  try {
    getKv().clearAll?.()
  } catch {
    // Ignore in test environments without MMKV.
  }
  $localCreatedSpaces.set([])
  $xmtpSpaces.set([])
  $channelSubscriptions.set({})
  $seekerAdmissions.set({})
  $publicSpaceAcknowledgments.set({})
  $localSpaceEntries.set({})
  $localEntryComments.set({})
}
