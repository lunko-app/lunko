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
import { useResolvedBar } from '@/features/my-lunko/data-access/layout-store'
import { swapVisible } from '@/features/my-lunko/util/features'
import { PayUiLine, useWalletConnect } from '@/features/pay/ui/pay-ui-parts'
import { PracticeVaultEntry } from '@/features/practice-vault-gate/gate'
import { useWalletLink, WalletLinkUnfinished } from '@/features/wallet/data-access/use-wallet-link'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { MoneyUiFunds } from '@/features/wallet/ui/money-ui-funds'
import { MoneyUiWallet } from '@/features/wallet/ui/money-ui-wallet'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy } from '@/i18n/language'
import { Button, LinkText } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { Card, Screen, SectionTitle } from '@/ui/surface'
import { HeaderMenuButton } from '@/ui/tab-bar'
import { Txt } from '@/ui/text'

// The Money tab (P-03): "My money" first, then the market colour and the four doors into the
// Market, then activity and the wallet, and last the Practice money switch (S-15). Swap and the
// Market follow their switches in My LUNKO (P-14).

export function MoneyFeatureHome() {
  const copy = useCopy(MONEY_COPY)
  const router = useRouter()
  const queryClient = useQueryClient()
  const features = useFeatures()
  const resolvedBar = useResolvedBar()
  const showHeaderMenu = resolvedBar.barHidden && resolvedBar.menuInHeader
  const wallet = useMobileWallet()
  const { account, connect } = wallet
  const { cluster } = useAppCluster()
  const practice = cluster.id === 'solana:devnet'
  const { handle, link } = useWalletLink()
  const [linkUnfinished, setLinkUnfinished] = useState(false)
  const [refreshing, setRefreshing] = useState(false)

  // With a @name, one wallet visit connects and links: the wallet approves and signs Edge's sign-in.
  async function connectAndLink() {
    setLinkUnfinished(false)
    if (!handle) {
      await connect()
      return
    }
    try {
      await link.mutateAsync()
    } catch (error) {
      if (!(error instanceof WalletLinkUnfinished)) throw error
      console.warn('Wallet link unfinished:', formatError(error.cause))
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
      console.warn('Wallet did not revoke access:', formatError(error))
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
        queryClient.invalidateQueries({ queryKey: ['fiat-estimate'] }),
        queryClient.invalidateQueries({ queryKey: ['wallet-tokens'] }),
        queryClient.invalidateQueries({ queryKey: ['token-price'] }),
        queryClient.invalidateQueries({ queryKey: ['usd-rate'] }),
      ])
    } finally {
      setRefreshing(false)
    }
  }

  function openMarket(section?: MarketSection) {
    router.push(section ? { params: { section }, pathname: '/market' } : '/market')
  }

  const onSwap = account && swapVisible(features) ? () => router.push('/swap') : null

  return (
    <Screen
      accessory={
        practice || showHeaderMenu ? (
          <View style={styles.headerAccessory}>
            {practice ? <ClusterUiPracticeTag /> : null}
            {showHeaderMenu ? <HeaderMenuButton /> : null}
          </View>
        ) : null
      }
      onRefresh={() => void refresh()}
      refreshing={refreshing}
      title={copy.title}
      veilLight={false}
    >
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
          {connection.problem ? <PayUiLine text={connection.problem} tone="caution" /> : null}
          <Button icon="wallet" loading={connection.connecting} onPress={() => void connection.connect()}>
            {copy.connect}
          </Button>
        </Card>
      )}
      {linkUnfinished ? <PayUiLine text={copy.linkUnfinished} tone="caution" /> : null}

      {features.lens && resolvedBar.defaultSections.has('market') ? (
        <>
          <MarketUiWeather onPress={() => openMarket()} />
          <SectionTitle accessory={<LinkText onPress={() => openMarket()}>{copy.marketAll}</LinkText>}>
            {copy.market}
          </SectionTitle>
          <MarketUiSections onOpen={openMarket} />
        </>
      ) : features.lens ? (
        <MarketUiWeather onPress={() => openMarket()} />
      ) : null}

      {account ? (
        <>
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
        </>
      ) : null}
      <ClusterUiPracticeSwitch />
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
  connect: { gap: space[4] },
  connectWords: { gap: space[2] },
  headerAccessory: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
})
