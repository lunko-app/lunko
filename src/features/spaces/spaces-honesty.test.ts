import { describe, expect, it, jest } from '@jest/globals'

import {
  assertRoleCanAuthorContent,
  RoleContentAuthoringForbiddenError,
  validateGroupSpaceMetadata,
} from '@/adapters/messaging/port'
import { DISCOVERABLE_COMMUNITY_SPACES, getSpaceEntries } from '@/features/spaces/data-access/spaces-directory'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import { evaluateSeekerGate } from '@/features/spaces/util/seeker-gate'
import { paletteFor } from '@/ui/look'
import { TOKENS } from '@/ui/tokens.generated'

jest.mock('react-native-mmkv', () => ({ createMMKV: () => ({}) }))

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

describe('Seeker spaces honesty, claims, glossary & M-07 invariance (T-227, T-207)', () => {
  it('never fabricates a Seeker badge or .skr name on unverified wallets (H-07)', () => {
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

    // Verified `.skr` without Genesis Token passes `seeker_sgt_or_skr` without faking hardware `hasVerifiedSeekerBadge`.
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

  it('validates every discoverable space metadata, keeps unread counts unfabricated, and blocks admission_worker authoring', () => {
    for (const item of DISCOVERABLE_COMMUNITY_SPACES) {
      expect(() => validateGroupSpaceMetadata(item.metadata)).not.toThrow()
      expect(item.unreadCount).toBe(0)
      expect(item.creatorSkr).toBeUndefined()
      for (const entry of getSpaceEntries(item.conversationId)) {
        expect(entry.authorSkr).toBeUndefined()
        expect(entry.authorSeekerVerified).toBeUndefined()
      }
    }

    expect(() => assertRoleCanAuthorContent('admission_worker', 'channel')).toThrow(RoleContentAuthoringForbiddenError)
    expect(() => assertRoleCanAuthorContent('admission_worker', 'group')).toThrow(RoleContentAuthoringForbiddenError)
    expect(() => assertRoleCanAuthorContent('member', 'channel')).toThrow(RoleContentAuthoringForbiddenError)
    expect(() => assertRoleCanAuthorContent('superadmin', 'channel')).not.toThrow()
    expect(() => assertRoleCanAuthorContent('member', 'group')).not.toThrow()
  })

  it('matches verbatim CLAIMS.md §2 and §9 disclosures, GLOSSARY.md terms, and B-09 zero-jargon rule', () => {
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

    // Canonical GLOSSARY.md terms:
    expect(SPACES_COPY.uk.kinds.closedChat).toBe('Закритий чат')
    expect(SPACES_COPY.uk.kinds.openRoom).toBe('Відкрита кімната')
    expect(SPACES_COPY.uk.voiceRoom.askToSpeak).toBe('Попросити слово')
    expect(SPACES_COPY.uk.nothingLeaves.title).toBe('Нічого не виходить')

    const allStrings = [...collectStrings(SPACES_COPY.en), ...collectStrings(SPACES_COPY.uk)].join('\n')
    // Banned glossary synonyms:
    expect(allStrings).not.toMatch(/Приватна група|Секретний чат|Паблік|Публічна кімната/i)
    // Banned technical acronyms on user-facing screens (B-09):
    expect(allStrings).not.toMatch(/\b(MLS|SFrame|SFU|WebRTC|SGT|TEE|RPC|XMTP|TransferChecked|ATA|devnet)\b/)
  })

  it('keeps M-07 money action and state colours invariant across all 8 themes in both bases', () => {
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
