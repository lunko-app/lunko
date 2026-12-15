import type { Account } from '@/adapters/wallet'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { PRACTICE_CLUSTER_ID } from '@/features/cluster/data-access/practice-choice'
import { PAY_COPY } from '@/features/pay/pay-copy'
import { PayUiLine, type PayUiInfo } from '@/features/pay/ui/pay-ui-parts'
import { useWalletLink } from '@/features/wallet/data-access/use-wallet-link'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { formatError } from '@/features/wallet/util/format-error'
import { isWalletClosedByPerson, isWalletOnOtherNetwork } from '@/features/wallet/util/wallet-errors'
import { walletName } from '@/features/wallet/util/wallet-name'
import { useCopy } from '@/i18n/language'
import { Button, LinkText } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt, useLargeText } from '@/ui/text'

// The connected wallet: its name, the link to the person's @name, the Seeker badge and disconnect.
// The address waits under (i), ready to copy. The badge and the `.skr` name are shown only
// after Edge checked them for this very account.

type Problem = { info?: PayUiInfo; text: string; tone: 'caution' | 'danger' } | null

export function MoneyUiWallet({ account, disconnect }: { account: Account; disconnect: () => Promise<void> }) {
  const copy = useCopy(MONEY_COPY)
  const payCopy = useCopy(PAY_COPY)
  const practice = useAppCluster().cluster.id === PRACTICE_CLUSTER_ID
  const palette = usePalette()
  const largeText = useLargeText()
  const { badge, handle, identity, link, linked } = useWalletLink()
  const [problem, setProblem] = useState<Problem>(null)
  // The wallet Edge just found without a Seeker token: its «Show the Seeker badge» goes, the reason stays.
  const [noTokenFor, setNoTokenFor] = useState<string | null>(null)
  const [disconnecting, setDisconnecting] = useState(false)
  const isLinked = linked?.address === account.address
  const seeker = isLinked ? identity.data : undefined
  const subtitle = isLinked && handle ? [copy.linked(handle), seeker?.skr].filter(Boolean).join(' · ') : null

  async function handleDisconnect() {
    if (disconnecting) return
    setProblem(null)
    setDisconnecting(true)
    try {
      await disconnect()
    } catch (error) {
      // The screen gets a plain sentence; the technical reason goes to the device log of a development build only.
      if (__DEV__) console.warn('Wallet disconnect failed:', formatError(error))
      setProblem({ text: copy.disconnectFailed, tone: 'danger' })
    } finally {
      setDisconnecting(false)
    }
  }

  function handleLink() {
    setProblem(null)
    link.mutate(undefined, {
      onError: (error) => {
        if (isWalletClosedByPerson(error)) {
          setProblem({ text: copy.linkClosed, tone: 'caution' })
          return
        }
        if (isWalletOnOtherNetwork(error)) {
          // The link asks the wallet for the network the app's money runs in; its steps wait under the (i).
          const info = practice
            ? { body: copy.practiceSteps, title: copy.practice }
            : { body: payCopy.realNetworkSteps, title: payCopy.network }
          setProblem({ info, text: payCopy.connectOtherNetwork, tone: 'caution' })
          return
        }
        if (__DEV__) console.warn('Wallet link failed:', formatError(error))
        setProblem({ text: copy.linkFailed, tone: 'danger' })
      },
    })
  }

  function handleBadge(show: boolean) {
    setProblem(null)
    badge.mutate(show, {
      onError: (error) => {
        if (__DEV__) console.warn('Seeker badge failed:', formatError(error))
        setProblem({ text: copy.seekerFailed, tone: 'danger' })
      },
      onSuccess: (result) => {
        if (result.status === 'no_token') {
          setProblem({ text: copy.seekerNone, tone: 'caution' })
          setNoTokenFor(account.address)
        } else if (result.status === 'token_in_use') setProblem({ text: copy.seekerInUse, tone: 'caution' })
      },
    })
  }

  return (
    <Card level={1} style={styles.card}>
      <View style={styles.head}>
        <View style={[styles.badge, { backgroundColor: palette.sunken }]}>
          <Icon color={palette.text} name="wallet" size={20} />
        </View>
        <View style={styles.flex}>
          <Txt numberOfLines={1} variant="bodyStrong">
            {walletName(account.label, copy.wallet)}
          </Txt>
          {subtitle ? (
            <Txt numberOfLines={largeText ? 2 : 1} tone="secondary" variant="subhead">
              {subtitle}
            </Txt>
          ) : null}
        </View>
        <InfoButton
          accessibilityLabel={copy.address}
          body={copy.walletInfo}
          rows={[{ label: copy.address, value: account.address }]}
          title={copy.wallet}
        />
      </View>

      {handle && !isLinked ? (
        <View style={styles.line}>
          <Button disabled={link.isPending} kind="secondary" onPress={handleLink} size="small" style={styles.flex}>
            {link.isPending ? copy.linking : copy.linkTo(handle)}
          </Button>
          <InfoButton body={copy.linkInfo} title={copy.linkTo(handle)} />
        </View>
      ) : null}

      {isLinked ? (
        seeker?.seeker ? (
          <View style={styles.line}>
            {/* Shown only after the person's own tap and Edge's check of the Genesis Token. */}
            <View style={[styles.pill, { backgroundColor: palette.mood.calm.tint }]}>
              <Icon color={palette.mood.calm.text} filled name="seal-check" size={14} />
              <Txt color={palette.mood.calm.text} variant="caption">
                Seeker
              </Txt>
            </View>
            <LinkText onPress={() => handleBadge(false)}>{copy.seekerHide}</LinkText>
          </View>
        ) : noTokenFor === account.address ? null : (
          <View style={styles.line}>
            <Button
              disabled={badge.isPending || identity.isPending}
              kind="ghost"
              onPress={() => handleBadge(true)}
              size="small"
              style={styles.flex}
            >
              {badge.isPending ? copy.seekerChecking : copy.seekerShow}
            </Button>
            <InfoButton body={copy.seekerInfo} title={copy.seekerShow} />
          </View>
        )
      ) : null}

      {problem ? <PayUiLine info={problem.info} text={problem.text} tone={problem.tone} /> : null}

      <Button
        disabled={disconnecting}
        icon="sign-out"
        kind="ghost"
        onPress={() => void handleDisconnect()}
        size="small"
        style={styles.disconnect}
      >
        {disconnecting ? copy.disconnecting : copy.disconnect}
      </Button>
    </Card>
  )
}

const styles = StyleSheet.create({
  badge: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  card: { gap: space[3] },
  disconnect: { alignSelf: 'flex-start' },
  flex: { flex: 1 },
  head: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  line: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  pill: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: space[1],
    paddingHorizontal: space[2],
    paddingVertical: 2,
  },
})
