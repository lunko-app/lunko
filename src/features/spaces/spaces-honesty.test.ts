import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import {
  assertRoleCanAuthorContent,
  RoleContentAuthoringForbiddenError,
  type SpaceSummary,
  validateGroupSpaceMetadata,
} from '@/adapters/messaging/port'
import {
  $localCreatedSpaces,
  $xmtpSpaces,
  channelPayee,
  createCommunitySpace,
  DISCOVERABLE_COMMUNITY_SPACES,
  getMergedCommunitySpaces,
  getSpaceEntries,
  mapXmtpSpaceToItem,
  PaidChannelNeedsWallet,
} from '@/features/spaces/data-access/spaces-directory'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import {
  MEMO_V1_PROGRAM,
  MEMO_V2_PROGRAM,
  NVDAX_MAINNET_MINT,
  SKR_MAINNET_MINT,
  USDC_MAINNET_MINT,
} from '@/features/spaces/util/channel-pay'
import { isSamplePeer, sampleRoomPeers } from '@/features/spaces/util/sample-room'
import { hasSampleTranslation, sampleTranslation } from '@/features/spaces/util/sample-translation'
import { evaluateSeekerGate } from '@/features/spaces/util/seeker-gate'
import { paletteFor } from '@/ui/look'
import { TOKENS } from '@/ui/tokens.generated'

// The build flag, switched per test. The mock owns the object, so it exists before any module reads it.
// The switch and the list of opened stores live on the global object, so a module registry made
// afresh (jest.isolateModules) reads and writes the same ones.
interface TestGlobals {
  mockCommunity?: boolean
  mockOpenedStores?: string[]
}
jest.mock('@/core/build-flags', () => {
  const shared = globalThis as TestGlobals
  return {
    ...jest.requireActual<typeof import('@/core/build-flags')>('@/core/build-flags'),
    BUILD_FLAGS: {
      get community() {
        return shared.mockCommunity ?? true
      },
      set community(value: boolean) {
        shared.mockCommunity = value
      },
    },
  }
})
const mockFlags = jest.requireMock<{ BUILD_FLAGS: { community: boolean } }>('@/core/build-flags').BUILD_FLAGS
jest.mock('react-native-mmkv', () => ({
  createMMKV: ({ id }: { id: string }) => {
    const shared = globalThis as TestGlobals
    shared.mockOpenedStores = [...(shared.mockOpenedStores ?? []), id]
    return {}
  },
}))
jest.mock('@/features/account/data-access/account-store', () => {
  const { atom } = jest.requireActual<typeof import('nanostores')>('nanostores')
  return { $account: atom({ status: 'missing' }) }
})

// Made-up address of a creator's own linked wallet: no real person.
const OWN_WALLET = 'GNkvSiDmUbehZ1kF2GNn7PPQgzhRm96mz4oowWpHvnxT'

function collectStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value]
  if (typeof value === 'function') {
    return [String((value as (...args: unknown[]) => unknown)('Seeker', '10.01'))]
  }
  if (value && typeof value === 'object') {
    return Object.values(value).flatMap(collectStrings)
  }
  return []
}

function networkGroup(id: string, consent: SpaceSummary['consent'], memberCount?: number): SpaceSummary {
  return {
    consent,
    conversationId: id,
    createdAt: new Date(1_700_000_000_000),
    kind: 'group',
    last: null,
    ...(memberCount !== undefined ? { memberCount } : {}),
    metadata: { access: 'invite_only', kind: 'group', nothingLeaves: true, title: `Group ${id}`, v: 1 },
  } as SpaceSummary
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [path] : []
  })
}

describe('community preview: samples, payees and the build flag', () => {
  beforeEach(() => {
    mockFlags.community = true
    $xmtpSpaces.set([])
    $localCreatedSpaces.set([])
  })

  it('marks every sample space, post and comment as a sample', () => {
    expect(DISCOVERABLE_COMMUNITY_SPACES.length).toBeGreaterThan(0)
    for (const item of DISCOVERABLE_COMMUNITY_SPACES) {
      expect(item.isSample).toBe(true)
      expect(item.unreadCount).toBe(0)
      expect(item.creatorSkr).toBeUndefined()
      for (const entry of getSpaceEntries(item.conversationId)) {
        expect(entry.isSample).toBe(true)
        expect(entry.authorSkr).toBeUndefined()
        expect(entry.authorSeekerVerified).toBeUndefined()
      }
    }
  })

  it('gives no sample a payee, so no sample can be paid', () => {
    for (const item of DISCOVERABLE_COMMUNITY_SPACES) {
      expect(channelPayee(item)).toBeNull()
      if (item.metadata.paid) expect(item.metadata.paid.creatorWallet).toBe('')
      // Every other part of the sample metadata stays valid.
      const withoutPaid = { ...item.metadata, paid: undefined }
      if (!item.metadata.paid) expect(() => validateGroupSpaceMetadata(item.metadata)).not.toThrow()
      else expect(() => validateGroupSpaceMetadata({ ...withoutPaid, access: 'invite_only' })).not.toThrow()
    }
    expect(DISCOVERABLE_COMMUNITY_SPACES.some((item) => item.metadata.paid)).toBe(true)
  })

  it('pays a real channel only into the address written in it', () => {
    const sample = DISCOVERABLE_COMMUNITY_SPACES.find((item) => item.metadata.paid)
    expect(sample).toBeDefined()
    if (!sample?.metadata.paid) return
    const own = {
      ...sample,
      isSample: false,
      metadata: { ...sample.metadata, paid: { ...sample.metadata.paid, creatorWallet: OWN_WALLET } },
    }
    expect(channelPayee(own)).toBe(OWN_WALLET)
    const broken = {
      ...own,
      metadata: { ...own.metadata, paid: { ...own.metadata.paid, creatorWallet: 'not-a-wallet' } },
    }
    expect(channelPayee(broken)).toBeNull()
  })

  it('keeps no hard-coded wallet in the community code: only known mints and programs', () => {
    const known = new Set<string>([
      SKR_MAINNET_MINT,
      USDC_MAINNET_MINT,
      NVDAX_MAINNET_MINT,
      String(MEMO_V1_PROGRAM),
      String(MEMO_V2_PROGRAM),
    ])
    const unknown: string[] = []
    for (const file of sourceFiles(__dirname)) {
      const text = readFileSync(file, 'utf8')
      for (const match of text.matchAll(/['"`]([1-9A-HJ-NP-Za-km-z]{32,44})['"`]/g)) {
        if (!known.has(match[1] as string)) unknown.push(`${match[1]} in ${file}`)
      }
    }
    expect(unknown).toEqual([])
  })

  it('refuses to create a paid channel without the creator’s own linked wallet', async () => {
    await expect(
      createCommunitySpace({
        access: 'paid_solana_pay',
        creatorWallet: null,
        kind: 'channel',
        nothingLeaves: true,
        title: 'Paid notes',
      }),
    ).rejects.toBeInstanceOf(PaidChannelNeedsWallet)

    const created = await createCommunitySpace({
      access: 'paid_solana_pay',
      creatorWallet: OWN_WALLET,
      kind: 'channel',
      nothingLeaves: true,
      title: 'Paid notes',
    })
    expect(created.metadata.paid?.creatorWallet).toBe(OWN_WALLET)
    expect(channelPayee(created)).toBe(OWN_WALLET)
    expect(created.isSample).toBeFalsy()
    // Without a ready account the creator is not named: no made-up handle.
    expect(created.creatorHandle).toBeUndefined()
  })

  it('stores a price typed with a decimal comma as the same amount', async () => {
    const created = await createCommunitySpace({
      access: 'paid_solana_pay',
      creatorWallet: OWN_WALLET,
      kind: 'channel',
      nothingLeaves: true,
      paidAssetCode: 'USDC',
      paidHumanAmount: '0,1',
      title: 'Comma price',
    })
    expect(created.metadata.paid?.amount).toBe('100000')
    expect(created.priceOptions?.[0]?.humanAmount).toBe('0.1')
  })

  it('lists a network group only once it was accepted, and invents no creator or count for it', () => {
    $xmtpSpaces.set([networkGroup('net-allowed', 'allowed', 4), networkGroup('net-unknown', 'unknown', 9)])
    const ids = getMergedCommunitySpaces().map((item) => item.conversationId)
    expect(ids).toContain('net-allowed')
    expect(ids).not.toContain('net-unknown')

    const mapped = mapXmtpSpaceToItem(networkGroup('net-plain', 'allowed'), null)
    expect(mapped.creatorHandle).toBeUndefined()
    expect(mapped.creatorDisplayName).toBeUndefined()
    expect(mapped.memberCount).toBeUndefined()
    expect(mapped.isSample).toBeUndefined()
    expect(mapXmtpSpaceToItem(networkGroup('net-four', 'allowed', 4), null).memberCount).toBe(4)
  })

  it('shows nothing of the community preview in a build without it', async () => {
    mockFlags.community = false
    $xmtpSpaces.set([networkGroup('net-allowed', 'allowed', 4)])
    expect(getMergedCommunitySpaces()).toEqual([])
    await expect(
      createCommunitySpace({ access: 'invite_only', kind: 'group', nothingLeaves: true, title: 'x' }),
    ).rejects.toThrow()
  })

  it('opens no spaces store at start in a build without the community preview', () => {
    type Directory = typeof import('@/features/spaces/data-access/spaces-directory')
    const shared = globalThis as TestGlobals
    /** Loads the directory afresh in a build with or without the preview; returns the stores it opened. */
    function loadFresh(community: boolean): { opened: string[]; merged: number } {
      mockFlags.community = community
      shared.mockOpenedStores = []
      let merged = -1
      jest.isolateModules(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const fresh = require('@/features/spaces/data-access/spaces-directory') as Directory
        merged = fresh.getMergedCommunitySpaces().length
      })
      return { merged, opened: shared.mockOpenedStores ?? [] }
    }

    // The check itself works: a build with the preview opens the store at start and shows samples.
    const withPreview = loadFresh(true)
    expect(withPreview.opened).toContain('lunko-spaces')
    expect(withPreview.merged).toBeGreaterThan(0)

    expect(loadFresh(false)).toEqual({ merged: 0, opened: [] })
    mockFlags.community = true
  })

  it('seeds made-up voice-room speakers in a sample room only, each recognisable as a sample', () => {
    const sampleRoom = DISCOVERABLE_COMMUNITY_SPACES.find((item) => item.kind === 'room')
    expect(sampleRoom).toBeDefined()
    if (!sampleRoom) return
    const peers = sampleRoomPeers(sampleRoom)
    expect(peers.length).toBeGreaterThan(0)
    expect(peers.every(isSamplePeer)).toBe(true)
    // A real inbox id is hex; a made-up speaker never looks like one.
    expect(peers.some((peer) => /^[0-9a-f]{64}$/.test(peer.inboxId))).toBe(false)
    expect(sampleRoomPeers({ ...sampleRoom, isSample: false })).toEqual([])
    expect(isSamplePeer({ inboxId: 'a'.repeat(64) })).toBe(false)
  })

  it('translates samples for every reader, falling back to English', () => {
    expect(sampleTranslation('entry-sr-1', 'uk', 'de')).toMatch(/SKR/)
    expect(sampleTranslation('entry-sr-1', 'uk', 'en')).toBe(sampleTranslation('entry-sr-1', 'uk', 'fr'))
    expect(sampleTranslation('entry-sr-1', 'uk', 'uk')).toBeNull()
    expect(sampleTranslation('entry-lb-1', 'uk', 'en')).toMatch(/SKR/)
    expect(sampleTranslation('entry-lb-1', 'en', 'pl')).toBeNull()
    expect(sampleTranslation('not-a-sample', 'uk', 'en')).toBeNull()
    for (const item of DISCOVERABLE_COMMUNITY_SPACES) {
      for (const entry of getSpaceEntries(item.conversationId)) {
        if (entry.sourceLanguage !== 'en') expect(hasSampleTranslation(entry.id)).toBe(true)
      }
    }
  })
})

describe('community spaces wording and roles', () => {
  it('never fabricates a Seeker badge or .skr name on unverified wallets', () => {
    expect(evaluateSeekerGate('seeker_sgt_or_skr', false, null)).toEqual({
      denialReason: 'wallet_not_linked',
      eligible: false,
      hasVerifiedSeekerBadge: false,
      requiresSeekerGate: true,
      verifiedSkr: null,
    })

    expect(evaluateSeekerGate('seeker_sgt_or_skr', true, { seeker: false, skr: null })).toEqual({
      denialReason: 'missing_sgt_or_skr',
      eligible: false,
      hasVerifiedSeekerBadge: false,
      requiresSeekerGate: true,
      verifiedSkr: null,
    })

    // A verified `.skr` without a Genesis Token passes `seeker_sgt_or_skr` without a hardware badge.
    const skrOnly = evaluateSeekerGate('seeker_sgt_or_skr', true, { seeker: false, skr: 'taras.skr' })
    expect(skrOnly.eligible).toBe(true)
    expect(skrOnly.hasVerifiedSeekerBadge).toBe(false)
    expect(skrOnly.verifiedSkr).toBe('taras.skr')

    const sgtStrict = evaluateSeekerGate('seeker_sgt', true, { seeker: false, skr: 'taras.skr' })
    expect(sgtStrict.eligible).toBe(false)
    expect(sgtStrict.denialReason).toBe('missing_sgt')

    const fullSeeker = evaluateSeekerGate('seeker_sgt', true, { seeker: true, skr: 'taras.skr' })
    expect(fullSeeker.eligible).toBe(true)
    expect(fullSeeker.hasVerifiedSeekerBadge).toBe(true)
  })

  it('blocks content authoring by roles that may not post', () => {
    expect(() => assertRoleCanAuthorContent('admission_worker', 'channel')).toThrow(RoleContentAuthoringForbiddenError)
    expect(() => assertRoleCanAuthorContent('admission_worker', 'group')).toThrow(RoleContentAuthoringForbiddenError)
    expect(() => assertRoleCanAuthorContent('member', 'channel')).toThrow(RoleContentAuthoringForbiddenError)
    expect(() => assertRoleCanAuthorContent('superadmin', 'channel')).not.toThrow()
    expect(() => assertRoleCanAuthorContent('member', 'group')).not.toThrow()
  })

  it('keeps the public-space disclosures, product terms and plain words', () => {
    expect(SPACES_COPY.uk.disclosures.openChannelPublic).toBe(
      'Відкритий канал публічний: його читає кожен, хто має посилання',
    )
    expect(SPACES_COPY.en.disclosures.openChannelPublic).toBe(
      'An open channel is public: anyone with the link can read it',
    )
    expect(SPACES_COPY.uk.disclosures.openRoomPublic).toBe(
      'Відкрита кімната публічна: її слухає кожен, хто має посилання',
    )
    expect(SPACES_COPY.en.disclosures.openRoomPublic).toBe('An open room is public: anyone with the link can listen')
    expect(SPACES_COPY.uk.paidChannel.tokenizedStockClaim).toBe(
      'Картки з даними про токенізовані акції. Це не акції, а вимоги до компанії-тримача. Недоступно у США',
    )
    expect(SPACES_COPY.en.paidChannel.tokenizedStockClaim).toBe(
      'Data cards for tokenized stocks. They are claims on an issuer, not shares. Not available in the US',
    )

    expect(SPACES_COPY.uk.kinds.closedChat).toBe('Закритий чат')
    expect(SPACES_COPY.uk.kinds.openRoom).toBe('Відкрита кімната')
    expect(SPACES_COPY.uk.voiceRoom.askToSpeak).toBe('Попросити слово')
    expect(SPACES_COPY.uk.nothingLeaves.title).toBe('Нічого не виходить')

    const allStrings = [...collectStrings(SPACES_COPY.en), ...collectStrings(SPACES_COPY.uk)].join('\n')
    expect(allStrings).not.toMatch(/Приватна група|Секретний чат|Паблік|Публічна кімната/i)
    // No technical words on screens.
    expect(allStrings).not.toMatch(/\b(MLS|SFrame|SFU|WebRTC|SGT|TEE|RPC|XMTP|TransferChecked|ATA|devnet)\b/)
    // The sample descriptions shown on screen carry no technical words either.
    for (const item of DISCOVERABLE_COMMUNITY_SPACES) {
      expect(item.metadata.description ?? '').not.toMatch(/\b(MLS|SFrame|SFU|WebRTC|RPC|XMTP|devnet)\b/)
    }
  })

  it('keeps money action and state colours the same across all themes in both bases', () => {
    for (const base of ['daylight', 'twilight'] as const) {
      const canonical = paletteFor(base, 'violet')
      for (const theme of TOKENS.themes.order) {
        const themed = paletteFor(base, theme)
        expect(themed.money).toBe(canonical.money)
        expect(themed.onMoney).toBe(canonical.onMoney)
        expect(themed.mood).toEqual(canonical.mood)
        expect(themed.danger).toBe(canonical.danger)
      }
    }
  })
})
