import {
  address,
  appendTransactionMessageInstructions,
  assertIsTransactionMessageWithSingleSendingSigner,
  createTransactionMessage,
  getBase58Decoder,
  pipe,
  setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash,
  signAndSendTransactionMessageWithSigners,
} from '@solana/kit'
import { useState } from 'react'
import { Linking, Pressable, StyleSheet, View } from 'react-native'

import { useMobileWallet } from '@/adapters/wallet'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { waitForConfirmation } from '@/features/chats/util/practice-receipt'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { formatClock } from '@/features/market/util/format'
import { PAY_COPY, formatTokenAmount } from '@/features/pay/pay-copy'
import { PayUiFacts, PayUiLine, useWalletConnect } from '@/features/pay/ui/pay-ui-parts'
import { settleSignature } from '@/features/pay/util/execute-payment'
import { newReference } from '@/features/pay/util/pay-request'
import { paymentProblem } from '@/features/pay/util/payment-problem'
import {
  type CommunitySpaceItem,
  type PaidPriceOption,
  recordChannelSubscription,
} from '@/features/spaces/data-access/spaces-directory'
import { useSpaceFiatEstimate } from '@/features/spaces/data-access/use-space-fiat-estimate'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import { SpaceTopBar } from '@/features/spaces/ui/space-pills'
import {
  buildChannelSubscriptionInstructions,
  computeSubscriptionExpiryMs,
  formatDayMonth,
  isTokenizedStockPayMint,
  makePaidSolanaPayConfig,
  resolveChannelPaymentVerdict,
} from '@/features/spaces/util/channel-pay'
import { approxFiat } from '@/i18n/currency'
import { formatWords } from '@/i18n/format'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { alpha, MoneyLookScope, radius, space, usePalette } from '@/ui/look'
import { LunkoColorMark } from '@/ui/mark'
import { type InfoRow, InfoButton } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Screen 2.2: Payment Review Before Signing — M-07 Surface (T-207; DECISIONS M-07, P-16 (7), W-02, W-08, B-01, B-09;
// CLAIMS.md §6, §9):
// Wrapped in `<MoneyLookScope>` on a clean M-07 surface with zero chat wallpaper and zero theme recolouring.
// Displays the Chat-Coil mark with its Lime eye, token amount + fiat estimate with timestamp & CoinGecko
// attribution, recipient, access expiry date, Solana network fee, and the 3 mandatory honesty lines + (i)
// offline 24/7 admission disclosure.

export function SpaceChannelPayReview({
  onBack,
  onPaid,
  option,
  space: item,
}: {
  onBack: () => void
  onPaid: () => void
  option: PaidPriceOption
  space: CommunitySpaceItem
}) {
  return (
    <MoneyLookScope>
      <SpaceChannelPayReviewInner onBack={onBack} onPaid={onPaid} option={option} space={item} />
    </MoneyLookScope>
  )
}

function SpaceChannelPayReviewInner({
  onBack,
  onPaid,
  option,
  space: item,
}: {
  onBack: () => void
  onPaid: () => void
  option: PaidPriceOption
  space: CommunitySpaceItem
}) {
  const copy = useCopy(SPACES_COPY)
  const payCopy = useCopy(PAY_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const wallet = useMobileWallet()
  const connection = useWalletConnect(wallet.connect)
  const { client } = useAppCluster()

  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [openedAtMs] = useState(() => Date.now())

  const periodDays = item.metadata.paid?.periodDays === undefined ? 30 : item.metadata.paid.periodDays
  const creatorWallet = item.metadata.paid?.creatorWallet?.trim() ?? ''
  const config = creatorWallet
    ? makePaidSolanaPayConfig({
        assetCode: option.assetCode,
        creatorWallet,
        customMint: option.mint !== 'SOL' ? option.mint : undefined,
        humanAmount: option.humanAmount,
        periodDays,
      })
    : null
  const isStockAsset = option.assetCode === 'NVDAx' || isTokenizedStockPayMint(option.mint)

  const fiat = useSpaceFiatEstimate(option.assetCode, option.humanAmount)
  const asOfWord = lang === 'uk' ? 'станом на' : lang === 'en' ? 'as of' : formatWords(lang).asOf

  const previewExpiresMs = computeSubscriptionExpiryMs(openedAtMs, periodDays)
  const untilText =
    previewExpiresMs !== null
      ? copy.paidChannel.unlocksUntilValue(item.metadata.title, formatDayMonth(previewExpiresMs))
      : copy.paidChannel.unlocksForeverValue(item.metadata.title)

  const recipientDisplay = item.creatorSkr
    ? `${item.creatorDisplayName} (${item.creatorSkr})`
    : `${item.creatorDisplayName} (@${item.creatorHandle})`

  // Raw base58 addresses sit under (i) only, never on the main screen (B-09).
  const infoRows: InfoRow[] = [
    { label: copy.paidChannel.recipientLabel, value: recipientDisplay },
    { label: copy.paidChannel.recipientAddressLabel(item.creatorDisplayName), value: creatorWallet },
    ...(wallet.account ? [{ label: payCopy.yourAddress, value: wallet.account.address }] : []),
    { label: copy.paidChannel.networkFeeLabel, value: copy.paidChannel.feeEstimateDefault },
  ]

  async function handleSignAndPay() {
    if (busy) return
    if (!wallet.account) {
      await connection.connect()
      return
    }
    if (!config || !creatorWallet) {
      setProblem(payCopy.notAccepted)
      return
    }
    setBusy(true)
    setProblem(null)
    try {
      const reference = newReference()
      const {
        context: { slot: minContextSlot },
        value: latestBlockhash,
      } = await client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send()

      let resolvedDecimals: number | undefined
      let resolvedTokenProgram: ReturnType<typeof address> | undefined
      if (config.mint !== 'SOL') {
        const mintAddr = address(config.mint)
        const { value } = await client.rpc
          .getAccountInfo(mintAddr, { commitment: 'confirmed', encoding: 'jsonParsed' })
          .send()
        const parsed = value?.data as { parsed?: { info?: { decimals?: unknown } } } | undefined
        if (typeof parsed?.parsed?.info?.decimals === 'number') {
          resolvedDecimals = parsed.parsed.info.decimals
        }
        if (value?.owner) {
          resolvedTokenProgram = value.owner
        }
      }

      const signer = wallet.getTransactionSigner(wallet.account.address, minContextSlot)
      const instructions = await buildChannelSubscriptionInstructions({
        config,
        payer: signer,
        reference,
        resolvedDecimals,
        resolvedTokenProgram,
      })

      const message = pipe(
        createTransactionMessage({ version: 0 }),
        (draft) => setTransactionMessageFeePayerSigner(signer, draft),
        (draft) => setTransactionMessageLifetimeUsingBlockhash(latestBlockhash, draft),
        (draft) => appendTransactionMessageInstructions(instructions, draft),
      )
      assertIsTransactionMessageWithSingleSendingSigner(message)

      const sigBytes = await signAndSendTransactionMessageWithSigners(message)
      const signature = getBase58Decoder().decode(sigBytes)
      const waitVerdict = await waitForConfirmation(client, signature)
      const verdict = await resolveChannelPaymentVerdict(waitVerdict, () =>
        settleSignature(client, signature, latestBlockhash.lastValidBlockHeight),
      )
      if (verdict === 'failed') {
        setProblem(payCopy.notAccepted)
        return
      }
      if (verdict === 'expired') {
        setProblem(payCopy.notLanded)
        return
      }
      if (verdict === 'waiting') {
        setProblem(payCopy.notConfirmedYet)
        return
      }
      recordChannelSubscription({
        assetCode: option.assetCode,
        conversationId: item.conversationId,
        humanAmount: option.humanAmount,
        periodDays,
        reference,
        signature,
      })
      onPaid()
    } catch (error) {
      setProblem(paymentProblem(error, payCopy.problems))
    } finally {
      setBusy(false)
    }
  }

  return (
    <View style={[styles.root, { backgroundColor: palette.canvas }]}>
      <SpaceTopBar
        backLabel={chatsCopy.back}
        onBack={onBack}
        title={copy.paidChannel.reviewTitle}
        trailing={
          <InfoButton
            accessibilityLabel={copy.paidChannel.reviewTitle}
            body={copy.paidChannel.honestyOfflineAdmission}
            rows={infoRows}
            title={copy.paidChannel.reviewTitle}
          />
        }
      />

      <Screen scroll>
        <View style={styles.topSection}>
          <View
            style={[
              styles.reviewBadge,
              {
                backgroundColor: palette.mood.calm.tint,
                borderColor: alpha(palette.mood.calm.text, 0.25),
              },
            ]}
          >
            <LunkoColorMark bodyColor={palette.text} size={18} />
            <Txt color={palette.mood.calm.text} variant="subhead" weight={700}>
              {copy.paidChannel.reviewPill}
            </Txt>
          </View>

          <View style={styles.amountRow}>
            <View style={[styles.tokenCircle, { backgroundColor: palette.sunken, borderColor: palette.border }]}>
              <Txt variant="bodyStrong">{option.assetCode.slice(0, 1)}</Txt>
            </View>
            <Txt tabular variant="amount">
              {formatTokenAmount(option.humanAmount, lang)}
            </Txt>
            <Txt tone="secondary" variant="title2">
              {option.assetCode}
            </Txt>
          </View>

          <View style={styles.fiatWrap}>
            <Txt tabular tone="secondary" variant="subhead">
              {fiat
                ? `${approxFiat(fiat.value, fiat.currency, lang)} ${asOfWord} ${formatClock(fiat.asOf)} · ${copy.paidChannel.signTokenNote}`
                : copy.paidChannel.signTokenNote}
            </Txt>
            {fiat?.attribution.map((line) => (
              <Pressable
                accessibilityRole="link"
                hitSlop={6}
                key={line.url}
                onPress={() => void Linking.openURL(line.url)}
              >
                <Txt style={styles.underline} tone="tertiary" variant="footnote">
                  {line.text}
                </Txt>
              </Pressable>
            ))}
          </View>
        </View>

        <PayUiFacts
          rows={[
            { label: copy.paidChannel.recipientLabel, value: recipientDisplay },
            { label: copy.paidChannel.unlocksLabel, value: untilText },
            { label: copy.paidChannel.networkFeeLabel, value: copy.paidChannel.feeEstimateDefault },
          ]}
        />

        {isStockAsset ? (
          <Card style={styles.stockNotice}>
            <Txt tone="secondary" variant="footnote">
              {copy.paidChannel.tokenizedStockClaim}
            </Txt>
          </Card>
        ) : null}

        <Card style={styles.honestyCard}>
          <HonestyBullet
            text={periodDays !== null ? copy.paidChannel.honestyUnlocks30d : copy.paidChannel.honestyUnlocksOneTime}
          />
          <HonestyBullet text={copy.paidChannel.honestyPublicChain} />
          <HonestyBullet text={copy.paidChannel.honestyNoUndo} />

          <View style={[styles.offlineRow, { borderTopColor: palette.border }]}>
            <Icon color={palette.text2} name="info" size={16} />
            <Txt style={styles.flex} tone="secondary" variant="footnote">
              {copy.paidChannel.honestyOfflineAdmission}
            </Txt>
          </View>
        </Card>

        {connection.problem && !wallet.account ? <PayUiLine text={connection.problem} tone="caution" /> : null}
        {problem ? <PayUiLine text={problem} tone="danger" /> : null}

        <Button
          disabled={Boolean(wallet.account) && (!config || !creatorWallet)}
          kind="money"
          loading={busy || connection.connecting}
          onPress={() => void handleSignAndPay()}
        >
          {wallet.account ? copy.paidChannel.signInWallet : copy.paidChannel.connectWalletFirst}
        </Button>
      </Screen>
    </View>
  )
}

function HonestyBullet({ text }: { text: string }) {
  const palette = usePalette()
  return (
    <View style={styles.bulletRow}>
      <View style={[styles.dot, { backgroundColor: palette.text2 }]} />
      <Txt style={styles.flex} tone="secondary" variant="subhead">
        {text}
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  amountRow: { alignItems: 'baseline', flexDirection: 'row', gap: space[2] },
  bulletRow: { alignItems: 'flex-start', flexDirection: 'row', gap: space[2] },
  dot: { borderRadius: 3, height: 6, marginTop: 8, width: 6 },
  fiatWrap: { gap: 4 },
  flex: { flex: 1 },
  honestyCard: { gap: space[3] },
  offlineRow: {
    alignItems: 'flex-start',
    borderTopWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    paddingTop: space[2],
  },
  reviewBadge: {
    alignItems: 'center',
    alignSelf: 'flex-start',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[3],
    paddingVertical: 6,
  },
  root: { flex: 1 },
  stockNotice: { gap: 4 },
  tokenCircle: {
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: 18,
    borderWidth: 1,
    height: 36,
    justifyContent: 'center',
    width: 36,
  },
  topSection: { gap: space[3] },
  underline: { textDecorationLine: 'underline' },
})
