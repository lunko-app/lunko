import { useQuery } from '@tanstack/react-query'
import type { Account } from '@wallet-ui/react-native-kit'
import { useFocusEffect } from 'expo-router'
import { useCallback, useState } from 'react'
import { Share, StyleSheet, View } from 'react-native'

import { fiatEstimateQuery } from '@/features/pay/data-access/use-fiat-estimate'
import { useGetBalance } from '@/features/wallet/data-access/use-get-balance'
import { useHoldingPrices } from '@/features/wallet/data-access/use-token-estimate'
import { useWalletTokens } from '@/features/wallet/data-access/use-wallet-tokens'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { MoneyUiHoldings, MoneyUiSources } from '@/features/wallet/ui/money-ui-holdings'
import { formatSol, solAmount } from '@/features/wallet/util/format-sol'
import { estimatesOf } from '@/features/wallet/util/holdings'
import { approxFiat } from '@/i18n/currency'
import { useCurrency } from '@/i18n/currency-store'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button, LinkText } from '@/ui/button'
import { radius, space, usePalette } from '@/ui/look'
import { QrCode } from '@/ui/qr-code'
import { InfoBody, InfoButton, Sheet } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'
import { VeilAmount } from '@/ui/veil-amount'

// "My money" (P-03): every token the wallet holds — SOL, USDC, SKR, a bought stock (P-15) — under
// one Veil until a tap (P-11 (12)): the tap shows every amount and its estimate in the person's
// currency (C-139), with "as of" and the sources once; veiled, not even «≈» gives a sum away. Then the two ways to move
// money — receive and swap. Practice money shows its SOL only. A token Edge does not price is
// counted under the list, never named: anyone can send one.

export function MoneyUiFunds({
  account,
  onSwap,
  practice,
}: {
  account: Account
  /** Null when Swap is switched off in My LUNKO (P-14 (7)). */
  onSwap: (() => void) | null
  practice: boolean
}) {
  const copy = useCopy(MONEY_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const balance = useGetBalance(account.address)
  const [receiving, setReceiving] = useState(false)
  const [shown, setShown] = useState(false)
  useFocusEffect(useCallback(() => () => setShown(false), []))
  const lamports = balance.data?.value
  // Practice money has no price: no estimate is asked for it.
  const currency = useCurrency()
  const sol =
    useQuery({ ...fiatEstimateQuery('SOL', solAmount(lamports ?? 0n), currency), enabled: !practice }).data ?? null
  const tokens = useWalletTokens(account.address, !practice)
  const holdings = tokens.data ?? []
  const prices = useHoldingPrices(holdings, !practice)
  // A failed refresh keeps the last value: say so rather than pass it off as current.
  const stale = lamports !== undefined && balance.isError

  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <Txt style={styles.flex} tone="secondary" variant="subhead">
          {copy.myFunds}
        </Txt>
        <InfoButton body={copy.fundsInfo} size={18} title={copy.myFunds} />
      </View>

      {lamports !== undefined ? (
        <View style={styles.amount}>
          <VeilAmount onToggle={() => setShown(!shown)} revealed={shown} text={formatSol(lamports, lang)} />
          {practice ? (
            <Txt tone="tertiary" variant="footnote">
              {copy.practiceNote}
            </Txt>
          ) : shown && sol ? (
            <Txt tabular tone="secondary" variant="subhead">
              {approxFiat(sol.value, sol.currency, lang)}
            </Txt>
          ) : null}
          {stale ? (
            <Txt tone="tertiary" variant="footnote">
              {copy.balanceStale}
            </Txt>
          ) : null}
        </View>
      ) : balance.isError ? (
        <View style={styles.amount}>
          <Txt tone="secondary" variant="callout">
            {copy.balanceFailed}
          </Txt>
          <LinkText onPress={() => void balance.refetch()}>{copy.tryAgain}</LinkText>
        </View>
      ) : (
        <View accessibilityElementsHidden style={[styles.placeholder, { backgroundColor: palette.sunken }]} />
      )}

      {shown && !practice ? (
        <>
          <MoneyUiHoldings holdings={holdings} prices={prices} />
          {tokens.isError && !tokens.data ? (
            <View style={styles.amount}>
              <Txt tone="secondary" variant="footnote">
                {copy.balanceFailed}
              </Txt>
              <LinkText onPress={() => void tokens.refetch()}>{copy.tryAgain}</LinkText>
            </View>
          ) : null}
          <MoneyUiSources estimates={[sol, ...estimatesOf(prices)]} />
        </>
      ) : null}

      <View style={styles.actions}>
        <Button
          icon="arrow-down-left"
          kind={onSwap ? 'secondary' : 'primary'}
          onPress={() => setReceiving(true)}
          size="small"
          style={styles.flex}
        >
          {copy.receive}
        </Button>
        {onSwap ? (
          <Button icon="arrows-down-up" onPress={onSwap} size="small" style={styles.flex}>
            {copy.swap}
          </Button>
        ) : null}
      </View>

      <Sheet onClose={() => setReceiving(false)} open={receiving} title={copy.receiveTitle}>
        {/* A Solana Pay link with no amount: any Solana wallet's camera reads it as this address. */}
        <View style={styles.qr}>
          <QrCode accessibilityLabel={copy.receiveQr} size={RECEIVE_QR_SIZE} value={`solana:${account.address}`} />
        </View>
        <InfoBody
          body={`${copy.receiveBody} ${copy.solanaOnly}`}
          rows={[{ label: copy.address, value: account.address }]}
        />
        <Button icon="share-network" kind="secondary" onPress={() => void Share.share({ message: account.address })}>
          {copy.shareAddress}
        </Button>
      </Sheet>
    </Card>
  )
}

const RECEIVE_QR_SIZE = 200

const styles = StyleSheet.create({
  actions: { flexDirection: 'row', gap: space[3] },
  amount: { gap: space[1] },
  card: { gap: space[4] },
  flex: { flex: 1 },
  head: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  placeholder: { borderRadius: radius.sm, height: 44, opacity: 0.7, width: '60%' },
  qr: { alignItems: 'center', borderRadius: radius.card, overflow: 'hidden', alignSelf: 'center' },
})
