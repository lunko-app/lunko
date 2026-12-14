import { useQueryClient } from '@tanstack/react-query'
import { useMobileWallet } from '@/adapters/wallet'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { ClusterUiPracticeSwitch } from '@/features/cluster/ui/cluster-ui-practice-switch'
import { ClusterUiPracticeTag } from '@/features/cluster/ui/cluster-ui-practice-tag'
import type { MarketSection } from '@/features/market/data-access/market-screen'
import { MarketUiSections } from '@/features/market/ui/market-ui-sections'
import { MarketUiWeather } from '@/features/market/ui/market-ui-weather'
import { useFeatures } from '@/features/my-lunko/data-access/features-store'
import {
  hideScreenBlock,
  moveScreenBlock,
  useRearrangeMode,
  useResolvedBar,
  useScreenBlocks,
} from '@/features/my-lunko/data-access/layout-store'
import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import { blockTitleFor, RearrangeBlockFrame, RearrangeTopBar } from '@/features/my-lunko/ui/rearrange-chrome'
import { swapVisible } from '@/features/my-lunko/util/features'
import { canHideScreenBlock, type MoneyBlockId } from '@/features/my-lunko/util/layout'
import { PayUiLine, useWalletConnect } from '@/features/pay/ui/pay-ui-parts'
import { PracticeVaultEntry } from '@/features/practice-vault-gate/gate'
import { useWalletLink, WalletLinkUnfinished } from '@/features/wallet/data-access/use-wallet-link'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { MoneyUiFunds } from '@/features/wallet/ui/money-ui-funds'
import { MoneyUiWallet } from '@/features/wallet/ui/money-ui-wallet'
import { formatError } from '@/features/wallet/util/format-error'
import { linkJoinsConnect } from '@/features/wallet/util/sign-wallet-challenge-core'
import { useCopy } from '@/i18n/language'
import { Button, LinkText } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { Card, Screen, SectionTitle } from '@/ui/surface'
import { HeaderMenuButton } from '@/ui/tab-bar'
import { Txt } from '@/ui/text'

// The Money tab: "My money" first, then the market colour and the four doors into the
// Market, then activity and the wallet, and last the Practice money switch. Swap and the
// Market follow their switches in My LUNKO.

export function MoneyFeatureHome() {
  const copy = useCopy(MONEY_COPY)
  const myCopy = useCopy(MY_LUNKO_COPY)
  const router = useRouter()
  const queryClient = useQueryClient()
  const features = useFeatures()
  const resolvedBar = useResolvedBar()
  const rearrangeMode = useRearrangeMode()
  const screenBlocks = useScreenBlocks()
  const showHeaderMenu = resolvedBar.menuInHeader && (resolvedBar.barHidden || resolvedBar.placement !== 'top')
  const wallet = useMobileWallet()
  const { account, connect } = wallet
  const { cluster } = useAppCluster()
  const practice = cluster.id === 'solana:devnet'
  const { handle, link } = useWalletLink()
  const [linkUnfinished, setLinkUnfinished] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  // With a @name on real money, one wallet visit connects and links: the wallet approves and signs Edge's
  // sign-in. In Practice money the wallet is set to the practice network, so it connects there alone and
  // the link waits on the wallet card as its own step.
  async function connectAndLink() {
    setLinkUnfinished(false)
    if (!handle || !linkJoinsConnect(cluster.id)) {
      await connect()
      return
    }
    try {
      await link.mutateAsync()
    } catch (error) {
      if (!(error instanceof WalletLinkUnfinished)) throw error
      if (__DEV__) console.warn('Wallet link unfinished:', formatError(error.cause))
      // Edge did not answer before the wallet opened: connect without the link, and offer it again.
      if (error.stage === 'challenge') await connect()
      setLinkUnfinished(true)
    }
  }
  const connection = useWalletConnect(connectAndLink)

  // Disconnecting also revokes the app's access inside the wallet (F5). If the wallet cannot be
  // reached or the person closes it, the app still forgets the connection on this phone.
  async function disconnect() {
    try {
      await wallet.connectAnd(async (session) => {
        // The session object is the whole wallet API; the library types it by the authorize half only.
        await wallet.deauthorizeSession(session as unknown as Parameters<typeof wallet.deauthorizeSession>[0])
      })
    } catch (error) {
      if (__DEV__) console.warn('Wallet did not revoke access:', formatError(error))
    }
    await wallet.disconnect()
    setLinkUnfinished(false)
  }

  async function refresh() {
    setRefreshing(true)
    try {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['get-balance'] }),
        queryClient.invalidateQueries({ queryKey: ['market-weather'] }),
        queryClient.invalidateQueries({ queryKey: ['coin-prices'] }),
        queryClient.invalidateQueries({ queryKey: ['wallet-tokens'] }),
        queryClient.invalidateQueries({ queryKey: ['market-token'] }),
      ])
    } finally {
      setRefreshing(false)
    }
  }

  function openMarket(section?: MarketSection) {
    router.push(section ? { params: { section }, pathname: '/market' } : '/market')
  }

  const onSwap = account && swapVisible(features) ? () => router.push('/swap') : null
  const hasQuickActions = swapVisible(features) || features.lens || Boolean(account)

  function isMoneyBlockVisible(blockId: MoneyBlockId): boolean {
    if (screenBlocks.moneyHidden.includes(blockId)) return false
    if (blockId === 'funds') return true
    if (blockId === 'quick') return hasQuickActions || rearrangeMode
    if (blockId === 'market') return features.lens
    return Boolean(account) || rearrangeMode
  }

  const visibleBlocks = screenBlocks.moneyOrder.filter(isMoneyBlockVisible)

  function renderMoneyBlockContent(blockId: MoneyBlockId) {
    if (blockId === 'funds') {
      return (
        <View style={styles.blockStack}>
          {account ? (
            <MoneyUiFunds account={account} onSwap={onSwap} practice={practice} />
          ) : (
            <Card style={styles.connect}>
              <View style={styles.connectWords}>
                <Txt variant="title3">{copy.connectTitle}</Txt>
                <Txt tone="secondary" variant="callout">
                  {copy.connectBody}
                </Txt>
                <Txt tone="tertiary" variant="footnote">
                  {copy.fundsInfo}
                </Txt>
              </View>
              {connection.problem ? (
                <PayUiLine info={connection.problemInfo} text={connection.problem} tone="caution" />
              ) : null}
              <Button icon="wallet" loading={connection.connecting} onPress={() => void connection.connect()}>
                {copy.connect}
              </Button>
            </Card>
          )}
          {linkUnfinished ? <PayUiLine text={copy.linkUnfinished} tone="caution" /> : null}
        </View>
      )
    }

    if (blockId === 'quick') {
      return (
        <View style={styles.quickRow}>
          {swapVisible(features) ? (
            <Button icon="arrows-down-up" kind="secondary" onPress={() => router.push('/swap')} size="small">
              {copy.swap}
            </Button>
          ) : null}
          {features.lens ? (
            <Button icon="chart-line-up" kind="secondary" onPress={() => openMarket()} size="small">
              {copy.market}
            </Button>
          ) : null}
          {account || rearrangeMode ? (
            <Button
              disabled={!account}
              icon="clock"
              kind="secondary"
              onPress={() => router.push('/activity')}
              size="small"
            >
              {copy.activity}
            </Button>
          ) : null}
        </View>
      )
    }

    if (blockId === 'market') {
      return (
        <View style={styles.blockStack}>
          <MarketUiWeather onPress={() => openMarket()} />
          {resolvedBar.defaultSections.has('market') ? (
            <>
              <SectionTitle accessory={<LinkText onPress={() => openMarket()}>{copy.marketAll}</LinkText>}>
                {copy.market}
              </SectionTitle>
              <MarketUiSections onOpen={openMarket} />
            </>
          ) : null}
        </View>
      )
    }

    return account ? (
      <View style={styles.blockStack}>
        <Card level={1} padded={false}>
          <Row
            chevron
            leading={<RowBadge />}
            onPress={() => router.push('/activity')}
            subtitle={copy.activityHint}
            title={copy.activity}
          />
        </Card>
        <PracticeVaultEntry />
        <MoneyUiWallet account={account} disconnect={disconnect} />
      </View>
    ) : (
      <Card level={1} padded={false}>
        <Row leading={<RowBadge />} subtitle={copy.activityHint} title={copy.activity} />
      </Card>
    )
  }

  return (
    <Screen
      accessory={
        !rearrangeMode && (practice || showHeaderMenu) ? (
          <View style={styles.headerAccessory}>
            {practice ? <ClusterUiPracticeTag /> : null}
            {showHeaderMenu ? <HeaderMenuButton /> : null}
          </View>
        ) : null
      }
      header={rearrangeMode ? <RearrangeTopBar /> : undefined}
      onRefresh={rearrangeMode ? undefined : () => void refresh()}
      refreshing={refreshing}
      title={rearrangeMode ? undefined : copy.title}
      veilLight={false}
    >
      {visibleBlocks.map((blockId, index) => {
        const content = renderMoneyBlockContent(blockId)
        if (!rearrangeMode) return <View key={blockId}>{content}</View>
        return (
          <RearrangeBlockFrame
            canHide={canHideScreenBlock('money', blockId)}
            canMoveDown={index < visibleBlocks.length - 1}
            canMoveUp={index > 0}
            key={blockId}
            label={blockTitleFor('money', blockId, { moneyCopy: copy, myCopy })}
            onHide={() => hideScreenBlock('money', blockId)}
            onMoveDown={() => moveScreenBlock('money', blockId, 1)}
            onMoveUp={() => moveScreenBlock('money', blockId, -1)}
          >
            {content}
          </RearrangeBlockFrame>
        )
      })}
      <View pointerEvents={rearrangeMode ? 'none' : 'auto'} style={rearrangeMode ? styles.dimmed : undefined}>
        <ClusterUiPracticeSwitch />
      </View>
    </Screen>
  )
}

function RowBadge() {
  const palette = usePalette()
  return (
    <View style={[styles.badge, { backgroundColor: palette.sunken }]}>
      <Icon color={palette.text} name="clock" size={20} />
    </View>
  )
}

const styles = StyleSheet.create({
  badge: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  blockStack: { gap: space[4] },
  connect: { gap: space[4] },
  connectWords: { gap: space[2] },
  dimmed: { opacity: 0.45 },
  headerAccessory: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  quickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
})
