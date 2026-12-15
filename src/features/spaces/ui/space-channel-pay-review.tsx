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
import { useRef, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { useShieldedScreen } from '@/adapters/screen-shield'
import { useMobileWallet } from '@/adapters/wallet'
import { openExternal } from '@/core/open-external'
import { CHATS_COPY } from '@/features/chats/chats-copy'
import { waitForConfirmation } from '@/features/chats/util/practice-receipt'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { assertGenesis, genesisNetworkOf } from '@/features/cluster/data-access/genesis'
import { formatClock } from '@/features/market/util/format'
import { PAY_COPY, formatTokenAmount } from '@/features/pay/pay-copy'
import { PayUiFacts, PayUiLine, useWalletConnect } from '@/features/pay/ui/pay-ui-parts'
import { findPaymentByReference, settleSignature } from '@/features/pay/util/execute-payment'
import { newReference, type PayRequest } from '@/features/pay/util/pay-request'
import { paymentProblem } from '@/features/pay/util/payment-problem'
import {
  $pendingChannelPayments,
  channelPayee,
  type CommunitySpaceItem,
  forgetPendingChannelPayment,
  type PaidPriceOption,
  recordChannelSubscription,
  rememberPendingChannelPayment,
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
  type SpacePayAssetCode,
} from '@/features/spaces/util/channel-pay'
import {
  type ChannelPayPhase,
  checkEarlierChannelPayment,
  payButtonFor,
  walletSentNothing,
} from '@/features/spaces/util/channel-pay-attempt'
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
import { readLimit } from '@/features/pay/util/read-limit'

// Payment review before signing a channel subscription, on a clean money surface (`<MoneyLookScope>`)
// with no chat wallpaper and no theme recolouring. Shows the mark, the token amount and its fiat
// estimate with time and source, the recipient, the access end date, the network fee and the honesty
// lines. One payment reference per screen, made once; the button is off from the first tap until the
// outcome is known, and an unknown outcome is looked up on the chain before another payment.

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
  // A payment review: out of screenshots and recordings while it is on screen.
  useShieldedScreen('space-pay-review')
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
  const { client, cluster } = useAppCluster()

  // A payment of this channel whose outcome is still unknown, from an earlier visit: its reference is reused.
  const [earlier] = useState(() => $pendingChannelPayments.get()[item.conversationId] ?? null)
  const [reference] = useState(() => earlier?.reference ?? newReference())
  const [phase, setPhase] = useState<ChannelPayPhase>(() =>
    earlier
      ? {
          lastValidBlockHeight: earlier.lastValidBlockHeight ? BigInt(earlier.lastValidBlockHeight) : null,
          payer: earlier.payer,
          step: 'unknown',
        }
      : { step: 'ready' },
  )
  // Blocks a second tap before React draws the disabled button.
  const inFlight = useRef(false)
  const [problem, setProblem] = useState<string | null>(earlier ? payCopy.earlierUnchecked : null)
  const [openedAtMs] = useState(() => Date.now())

  const periodDays = item.metadata.paid?.periodDays === undefined ? 30 : item.metadata.paid.periodDays
  // The creator's own wallet, read from the channel; a sample or a channel without one has none.
  const creatorWallet = channelPayee(item) ?? ''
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
  const button = payButtonFor(phase)
  const busy = phase.step === 'busy'

  const fiat = useSpaceFiatEstimate(option.assetCode, option.humanAmount)
  const asOfWord = lang === 'uk' ? 'станом на' : lang === 'en' ? 'as of' : formatWords(lang).asOf

  const previewExpiresMs = computeSubscriptionExpiryMs(openedAtMs, periodDays)
  const untilText =
    previewExpiresMs !== null
      ? copy.paidChannel.unlocksUntilValue(item.metadata.title, formatDayMonth(previewExpiresMs))
      : copy.paidChannel.unlocksForeverValue(item.metadata.title)

  // Only what is known about the creator; without a name the channel itself stands for the recipient.
  const creatorName = item.creatorDisplayName ?? item.metadata.title
  const creatorTag = item.creatorSkr ?? (item.creatorHandle ? `@${item.creatorHandle}` : null)
  const recipientDisplay = creatorTag ? `${creatorName} (${creatorTag})` : creatorName

  // Raw base58 addresses sit under (i) only, never on the main screen.
  const infoRows: InfoRow[] = [
    { label: copy.paidChannel.recipientLabel, value: recipientDisplay },
    ...(creatorWallet ? [{ label: copy.paidChannel.recipientAddressLabel(creatorName), value: creatorWallet }] : []),
    ...(wallet.account ? [{ label: payCopy.yourAddress, value: wallet.account.address }] : []),
    { label: copy.paidChannel.networkFeeLabel, value: copy.paidChannel.feeEstimateDefault },
  ]

  function finishPaid(
    signature: string,
    paid: { assetCode: SpacePayAssetCode; humanAmount: string; periodDays: number | null },
  ) {
    recordChannelSubscription({
      assetCode: paid.assetCode,
      conversationId: item.conversationId,
      humanAmount: paid.humanAmount,
      periodDays: paid.periodDays,
      reference,
      signature,
    })
    forgetPendingChannelPayment(item.conversationId)
    setPhase({ signature, step: 'paid' })
    onPaid()
  }

  /** The outcome of an earlier try is not known: look the reference up before anything else. */
  async function checkEarlier(unknown: Extract<ChannelPayPhase, { step: 'unknown' }>) {
    const record = $pendingChannelPayments.get()[item.conversationId]
    const target = record
      ? { amount: record.amount, mint: record.mint, recipient: record.recipient }
      : config
        ? { amount: config.amount, mint: config.mint, recipient: creatorWallet }
        : null
    if (!target) {
      setProblem(payCopy.earlierUnchecked)
      return
    }
    setPhase({ step: 'busy' })
    setProblem(null)
    // Only the reference, the token and the recipient are read by the look-up.
    const lookup = {
      mint: target.mint === 'SOL' ? null : address(target.mint),
      recipient: address(target.recipient),
      reference: address(reference),
    } as Pick<PayRequest, 'mint' | 'recipient' | 'reference'> as PayRequest
    const verdict = await checkEarlierChannelPayment({
      blockHeight: () => client.rpc.getBlockHeight({ commitment: 'confirmed' }).send(readLimit()),
      findByReference: () => findPaymentByReference(client, lookup, BigInt(target.amount), unknown.payer),
      lastValidBlockHeight: unknown.lastValidBlockHeight,
    })
    if (verdict.kind === 'paid') {
      finishPaid(verdict.signature, {
        assetCode: record?.assetCode ?? option.assetCode,
        humanAmount: record?.humanAmount ?? option.humanAmount,
        periodDays: record ? record.periodDays : periodDays,
      })
      return
    }
    if (verdict.kind === 'not-paid') {
      forgetPendingChannelPayment(item.conversationId)
      setPhase({ step: 'ready' })
      setProblem(payCopy.notLanded)
      return
    }
    setPhase(unknown)
    setProblem(payCopy.earlierUnchecked)
  }

  async function pay(payer: string) {
    if (!config || !creatorWallet) {
      setProblem(copy.paidChannel.noPayee)
      return
    }
    setPhase({ step: 'busy' })
    setProblem(null)
    let lastValidBlockHeight: bigint | null = null
    // Set once the wallet may hold the payment: from then on an error leaves the outcome unknown.
    let walletOpened = false
    const unknownNow = (): ChannelPayPhase => ({ lastValidBlockHeight, payer, step: 'unknown' })
    try {
      // The node must be on the network the app shows before anything is built for the wallet.
      await assertGenesis(client.rpc, genesisNetworkOf(cluster.id), readLimit())
      const {
        context: { slot: minContextSlot },
        value: latestBlockhash,
      } = await client.rpc.getLatestBlockhash({ commitment: 'confirmed' }).send(readLimit())
      lastValidBlockHeight = latestBlockhash.lastValidBlockHeight

      let resolvedDecimals: number | undefined
      let resolvedTokenProgram: ReturnType<typeof address> | undefined
      if (config.mint !== 'SOL') {
        const mintAddr = address(config.mint)
        const { value } = await client.rpc
          .getAccountInfo(mintAddr, { commitment: 'confirmed', encoding: 'jsonParsed' })
          .send(readLimit())
        const parsed = value?.data as { parsed?: { info?: { decimals?: unknown } } } | undefined
        if (typeof parsed?.parsed?.info?.decimals === 'number') {
          resolvedDecimals = parsed.parsed.info.decimals
        }
        if (value?.owner) {
          resolvedTokenProgram = value.owner
        }
      }

      const signer = wallet.getTransactionSigner(address(payer), minContextSlot)
      const instructions = await buildChannelSubscriptionInstructions({
        config,
        payer: signer,
        reference: address(reference),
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

      // Kept before the wallet opens, so that leaving the screen or a restart never invites a second payment.
      rememberPendingChannelPayment({
        amount: config.amount,
        assetCode: option.assetCode,
        conversationId: item.conversationId,
        humanAmount: option.humanAmount,
        lastValidBlockHeight: latestBlockhash.lastValidBlockHeight.toString(),
        mint: config.mint,
        payer,
        periodDays,
        recipient: creatorWallet,
        reference,
      })
      walletOpened = true
      let sigBytes: Awaited<ReturnType<typeof signAndSendTransactionMessageWithSigners>>
      try {
        sigBytes = await signAndSendTransactionMessageWithSigners(message)
      } catch (walletError) {
        if (walletSentNothing(walletError)) {
          forgetPendingChannelPayment(item.conversationId)
          setPhase({ step: 'ready' })
          setProblem(paymentProblem(walletError, payCopy.problems, lang))
          return
        }
        setPhase(unknownNow())
        setProblem(payCopy.problems.unchecked)
        return
      }
      const signature = getBase58Decoder().decode(sigBytes)
      const waitVerdict = await waitForConfirmation(client, signature)
      const verdict = await resolveChannelPaymentVerdict(waitVerdict, () =>
        settleSignature(client, signature, latestBlockhash.lastValidBlockHeight),
      )
      if (verdict === 'failed') {
        forgetPendingChannelPayment(item.conversationId)
        setPhase({ step: 'ready' })
        setProblem(payCopy.notAccepted)
        return
      }
      if (verdict === 'expired') {
        forgetPendingChannelPayment(item.conversationId)
        setPhase({ step: 'ready' })
        setProblem(payCopy.notLanded)
        return
      }
      if (verdict === 'waiting') {
        setPhase(unknownNow())
        setProblem(payCopy.notConfirmedYet)
        return
      }
      finishPaid(signature, { assetCode: option.assetCode, humanAmount: option.humanAmount, periodDays })
    } catch (error) {
      if (walletOpened) {
        // The wallet may have sent it: the next tap looks on the chain instead of paying again.
        setPhase(unknownNow())
        setProblem(payCopy.problems.unchecked)
        return
      }
      // Nothing reached the wallet, so nothing was paid.
      setPhase({ step: 'ready' })
      setProblem(paymentProblem(error, payCopy.problems, lang))
    }
  }

  async function handlePress() {
    if (inFlight.current || button.disabled) return
    if (!wallet.account) {
      await connection.connect()
      return
    }
    inFlight.current = true
    try {
      if (phase.step === 'unknown') await checkEarlier(phase)
      else await pay(wallet.account.address)
    } finally {
      inFlight.current = false
    }
  }

  const buttonLabel = !wallet.account
    ? copy.paidChannel.connectWalletFirst
    : phase.step === 'unknown'
      ? payCopy.checkAgain
      : copy.paidChannel.signInWallet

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
                onPress={() => void openExternal(line.url)}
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

        {connection.problem && !wallet.account ? (
          <PayUiLine info={connection.problemInfo} text={connection.problem} tone="caution" />
        ) : null}
        {problem ? <PayUiLine text={problem} tone="danger" /> : null}

        {!creatorWallet ? <PayUiLine text={copy.paidChannel.noPayee} tone="caution" /> : null}

        <Button
          disabled={button.disabled || (Boolean(wallet.account) && !config && phase.step !== 'unknown')}
          kind="money"
          loading={busy || connection.connecting}
          onPress={() => void handlePress()}
        >
          {buttonLabel}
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
