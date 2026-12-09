import type { Account } from '@wallet-ui/react-native-kit'
import { useState } from 'react'
import { Share, StyleSheet, View } from 'react-native'

import { PayUiFiatLine } from '@/features/pay/ui/pay-ui-parts'
import { useGetBalance } from '@/features/wallet/data-access/use-get-balance'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { formatSol, solAmount } from '@/features/wallet/util/format-sol'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button, LinkText } from '@/ui/button'
import { radius, space, usePalette } from '@/ui/look'
import { QrCode } from '@/ui/qr-code'
import { InfoBody, InfoButton, Sheet } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'
import { VeilAmount } from '@/ui/veil-amount'

// "My money" (P-03): the balance under the Veil until a tap (P-11 (12)), its estimate in hryvnias
// with "as of" and the source, and the two ways to move it — receive and swap.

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
  const lamports = balance.data?.value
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
          <VeilAmount text={formatSol(lamports, lang)} />
          {practice ? (
            <Txt tone="tertiary" variant="footnote">
              {copy.practiceNote}
            </Txt>
          ) : (
            <PayUiFiatLine amount={solAmount(lamports)} currency="SOL" />
          )}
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
