import { StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { PAY_COPY } from '@/features/pay/pay-copy'
import {
  admitSeekerSpace,
  type CommunitySpaceItem,
  localizedSpaceDescription,
} from '@/features/spaces/data-access/spaces-directory'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import { SamplePill, SeekerPill, SpaceTopBar } from '@/features/spaces/ui/space-pills'
import { evaluateSeekerGate } from '@/features/spaces/util/seeker-gate'
import { useWalletLink } from '@/features/wallet/data-access/use-wallet-link'
import { isWalletConnectionCanceled } from '@/features/wallet/ui/wallet-ui-connect-button'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen, Well } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Screen 1.2: Seeker Entry Gate.
// Verifies Genesis Token or primary `.skr` ownership on `solana:mainnet` through Lunko Edge via a
// standard wallet signature (never a transfer), hides wallet address & balance from members, and
// shows a calm state when no Seeker asset is in the wallet (never fabricates a badge).

export function SpaceSeekerGateView({
  onAdmitted,
  onBack,
  space: item,
}: {
  onAdmitted: () => void
  onBack: () => void
  space: CommunitySpaceItem
}) {
  const copy = useCopy(SPACES_COPY)
  const payCopy = useCopy(PAY_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const walletLink = useWalletLink()
  const walletBound = Boolean(walletLink.linked)

  const verdict = evaluateSeekerGate(item.metadata.access, walletBound, walletLink.identity.data ?? null)

  const spaceIcon = item.kind === 'room' ? 'microphone' : item.kind === 'channel' ? 'megaphone' : 'users-three'
  const headerTitle = item.kind === 'room' ? copy.kinds.closedRoom : copy.seekerGate.headerTitle
  const linkProblem = walletLink.link.error
    ? isWalletConnectionCanceled(walletLink.link.error)
      ? payCopy.connectClosed
      : payCopy.connectFailed
    : null

  async function handleConfirm() {
    if (verdict.eligible) {
      if (admitSeekerSpace(item, walletBound, walletLink.identity.data ?? null)) {
        onAdmitted()
      }
      return
    }
    try {
      await walletLink.link.mutateAsync()
    } catch {
      // Handled via walletLink.link.error above.
    }
  }

  return (
    <View style={[styles.root, { backgroundColor: palette.canvas }]}>
      <SpaceTopBar
        backLabel={chatsCopy.back}
        onBack={onBack}
        title={headerTitle}
        trailing={
          <InfoButton
            accessibilityLabel={copy.seekerGate.privacyInfoTitle}
            body={copy.seekerGate.privacyInfoBody}
            title={copy.seekerGate.privacyInfoTitle}
          />
        }
      />
      <Screen scroll>
        <Card style={styles.card}>
          <View style={styles.headRow}>
            <View style={[styles.iconBox, { backgroundColor: palette.accentTint }]}>
              <Icon color={palette.accentText} name={spaceIcon} size={24} />
            </View>
            <View style={styles.headText}>
              <Txt variant="title3">{item.metadata.title}</Txt>
              <View style={styles.metaRow}>
                <Icon color={palette.text3} name="lock" size={13} />
                <Txt tone="secondary" variant="footnote">
                  {item.memberCount !== undefined
                    ? `${copy.list.membersCount(item.memberCount)} · ${copy.list.encryptedShort}`
                    : copy.list.encryptedShort}
                </Txt>
              </View>
            </View>
            {item.isSample ? <SamplePill /> : null}
          </View>

          <View style={styles.badgeWrap}>
            <SeekerPill label={copy.seekerGate.entryBadge} />
          </View>

          {localizedSpaceDescription(item, lang) ? (
            <Txt tone="secondary" variant="body">
              {localizedSpaceDescription(item, lang)}
            </Txt>
          ) : null}

          <View style={[styles.divider, { backgroundColor: palette.border }]} />

          <View style={styles.section}>
            <Txt variant="subhead" weight={700}>
              {copy.seekerGate.requiredTitle}
            </Txt>
            <Txt tone="secondary" variant="subhead">
              {item.metadata.access === 'seeker_sgt'
                ? copy.seekerGate.requiredSgtOnly
                : copy.seekerGate.requiredSgtOrSkr}
            </Txt>
          </View>

          <View style={styles.section}>
            <View style={styles.privacyHead}>
              <Txt variant="subhead" weight={700}>
                {copy.seekerGate.privacyTitle}
              </Txt>
              <InfoButton
                accessibilityLabel={copy.seekerGate.privacyInfoTitle}
                body={copy.seekerGate.privacyInfoBody}
                size={16}
                title={copy.seekerGate.privacyInfoTitle}
              />
            </View>
            <Txt tone="secondary" variant="subhead">
              {copy.seekerGate.privacyBody}
            </Txt>
          </View>

          <Txt tone="tertiary" variant="footnote">
            {copy.seekerGate.signatureOnlyNote}
          </Txt>

          {verdict.eligible ? (
            <Well style={styles.calmWell}>
              <Icon color={palette.mood.calm.text} filled name="check-circle" size={18} />
              <Txt color={palette.mood.calm.text} style={styles.flex} variant="subhead">
                {copy.seekerGate.verifiedReady}
              </Txt>
            </Well>
          ) : null}

          {linkProblem ? (
            <Well style={styles.calmWell}>
              <Icon color={palette.mood.caution.text} filled name="warning-circle" size={18} />
              <Txt color={palette.mood.caution.text} style={styles.flex} variant="subhead">
                {linkProblem}
              </Txt>
            </Well>
          ) : null}

          <Button
            icon={verdict.eligible ? 'chats-circle' : 'check-circle'}
            loading={walletLink.link.isPending || walletLink.identity.isFetching}
            onPress={() => void handleConfirm()}
          >
            {verdict.eligible ? copy.seekerGate.enterSpace : copy.seekerGate.confirmInWallet}
          </Button>
        </Card>

        {!verdict.eligible ? (
          <Well style={styles.noSeekerBox}>
            <Txt tone="secondary" variant="footnote">
              {copy.seekerGate.noSeekerInWallet}
            </Txt>
          </Well>
        ) : null}
      </Screen>
    </View>
  )
}

const styles = StyleSheet.create({
  badgeWrap: { alignItems: 'flex-start' },
  calmWell: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  card: { gap: space[3] },
  divider: { height: 1 },
  flex: { flex: 1 },
  headRow: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  headText: { flex: 1, gap: 2 },
  iconBox: {
    alignItems: 'center',
    borderRadius: radius.card,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  metaRow: { alignItems: 'center', flexDirection: 'row', gap: 5 },
  noSeekerBox: { gap: space[1] },
  privacyHead: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
  root: { flex: 1 },
  section: { gap: 4 },
})
