import { describe, expect, it } from '@jest/globals'

import {
  assertRoleCanAuthorContent,
  CONVERSATION_KINDS,
  GROUP_ROLE_PERMISSIONS,
  type GroupSpaceMetadata,
  MLS_SINGLE_CHANNEL_MAX_SUBSCRIBERS,
  parseGroupSpaceMetadata,
  publicSpaceDisclosureKind,
  RoleContentAuthoringForbiddenError,
  selectChannelTopology,
  serializeGroupSpaceMetadata,
} from './port'

const WORKER_INBOX = 'aa'.repeat(32)
const ADMIN_INBOX = 'bb'.repeat(32)
const SKR_MINT = 'SKRbvo6Gf7GondiT3BbTfuRDPqLWei4j2Qy2NPGZhW3'
const CREATOR_WALLET = 'SysvarRent111111111111111111111111111111111'

describe('Seam (5) — Conversation kinds, group roles and SpaceAccessPolicy metadata', () => {
  it('defines chat, group, channel and room and keeps admission_worker strictly add_remove_only', () => {
    expect(CONVERSATION_KINDS).toEqual(['chat', 'group', 'channel', 'room'])

    const worker = GROUP_ROLE_PERMISSIONS.admission_worker
    expect(worker).toEqual({
      canAddMembers: true,
      canAuthorContent: false,
      canEditMetadata: false,
      canManageRoles: false,
      canRemoveMembers: true,
      canSpeakInRoom: false,
      scope: 'add_remove_only',
    })

    for (const kind of CONVERSATION_KINDS) {
      expect(() => assertRoleCanAuthorContent('admission_worker', kind)).toThrow(RoleContentAuthoringForbiddenError)
    }

    // Regular members can write in groups, but in a broadcast channel only admin/superadmin/speaker author posts
    expect(() => assertRoleCanAuthorContent('member', 'group')).not.toThrow()
    expect(() => assertRoleCanAuthorContent('member', 'channel')).toThrow(RoleContentAuthoringForbiddenError)
    expect(() => assertRoleCanAuthorContent('admin', 'channel')).not.toThrow()
  })

  it('validates and round-trips v1 GroupSpaceMetadata for Seeker gates, paid Solana Pay channels and sharded MLS', () => {
    const paidChannel: GroupSpaceMetadata = {
      access: 'paid_solana_pay',
      channelBroadcast: {
        estimatedSubscribers: 4500,
        shardSize: 250,
        topology: selectChannelTopology('paid_solana_pay', 4500),
      },
      description: 'Daily Seeker research notes',
      kind: 'channel',
      nothingLeaves: true,
      paid: {
        amount: '100000000',
        creatorWallet: CREATOR_WALLET,
        graceHours: 48,
        mint: SKR_MINT,
        periodDays: 30,
      },
      roles: {
        [ADMIN_INBOX]: 'superadmin',
        [WORKER_INBOX]: 'admission_worker',
      },
      title: 'Seeker Alpha Notes',
      v: 1,
    }

    expect(paidChannel.channelBroadcast?.topology).toBe('sharded_mls_broadcast')
    const parsed = parseGroupSpaceMetadata(serializeGroupSpaceMetadata(paidChannel))
    expect(parsed).toEqual(paidChannel)
    expect(publicSpaceDisclosureKind(parsed)).toBeNull()

    const seekerGroup: GroupSpaceMetadata = {
      access: 'seeker_sgt',
      kind: 'group',
      maxMembers: 500,
      nothingLeaves: true,
      seekerGate: {
        refreshIntervalHours: 24,
        requireUniqueSgtMint: true,
      },
      title: 'Seeker Hardware Club',
      v: 1,
    }
    expect(parseGroupSpaceMetadata(serializeGroupSpaceMetadata(seekerGroup)).maxMembers).toBe(500)

    const openRoom: GroupSpaceMetadata = {
      access: 'public',
      kind: 'room',
      nothingLeaves: false,
      title: 'Weekly Seeker Townhall',
      v: 1,
    }
    expect(publicSpaceDisclosureKind(openRoom)).toBe('open_room')

    // Reject single_mls above 1,000 subscribers
    expect(() =>
      serializeGroupSpaceMetadata({
        ...paidChannel,
        channelBroadcast: {
          estimatedSubscribers: MLS_SINGLE_CHANNEL_MAX_SUBSCRIBERS + 1,
          topology: 'single_mls',
        },
      }),
    ).toThrow(/sharded_mls_broadcast/)

    // Reject public group or public space with nothingLeaves: true
    expect(() =>
      serializeGroupSpaceMetadata({
        access: 'public',
        kind: 'group',
        nothingLeaves: false,
        title: 'Bad Public Group',
        v: 1,
      }),
    ).toThrow(/Interactive groups cannot use "public"/)

    expect(() =>
      serializeGroupSpaceMetadata({
        ...openRoom,
        nothingLeaves: true,
      }),
    ).toThrow(/nothingLeaves/)
  })
})
