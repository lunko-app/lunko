import { useQuery } from '@tanstack/react-query'
import { useShieldWhile } from '@/adapters/screen-shield'
import { useMobileWallet } from '@/adapters/wallet'
import { useEffect, useId, useRef, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { EdgeUnreachableError, fetchSeekerIdentity, isWalletBoundTo } from '@/features/account/data-access/edge-account'
import { waitForConfirmation } from '@/features/chats/util/practice-receipt'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { ClusterUiPracticeFix } from '@/features/cluster/ui/cluster-ui-practice-switch'
import { formatTokenAmount, PAY_COPY } from '@/features/pay/pay-copy'
import {
  hasPaidBefore,
  addressPaidFor,
  knownRecipients,
  pendingPayments,
  rememberRecipient,
} from '@/features/pay/data-access/pending-payments'
import { PayUiCheckbox, PayUiFacts, PayUiFiatLine, PayUiLine, useWalletConnect } from '@/features/pay/ui/pay-ui-parts'
import {
  executePayment,
  quotePayment,
  reconcilePendingPayment,
  settleSignature,
  type SignatureVerdict,
} from '@/features/pay/util/execute-payment'
import { fromBaseUnits, isExpired, type PayRequest } from '@/features/pay/util/pay-request'
import { notEnoughText, paymentProblem } from '@/features/pay/util/payment-problem'
import { type CheckState, checkRequest, strongestState } from '@/features/pay/util/request-checks'
import { verifyRequestProof } from '@/features/pay/util/verify-pay-request'
import { formatError } from '@/features/wallet/util/format-error'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { MoneyLookScope, space, usePalette } from '@/ui/look'
import { type InfoRow, InfoButton } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

type Stage = 'idle' | 'signing' | 'checking' | 'confirming' | 'sending-receipt'

/** A check's state as a line tone: a quiet check (expired) reads grey, never as a warning. */
const CHECK_TONE: Record<CheckState, 'quiet' | 'caution' | 'danger'> = {
  caution: 'caution',
  danger: 'danger',
  quiet: 'quiet',
}

/**
 * A Verified Request in a chat: the recipient's wallet signed every
 * field, Edge confirms that the address belongs to the name, and the checks run before the wallet
 * opens. The person approves in the wallet; the app never signs. The receipt goes back to the chat
 * only after the network confirms the payment.
 */
export function PayUiVerifiedRequest(props: {
  /**
   * `send`: this person sends money on their own. The fields were made on
   * this phone from the address the recipient shared in the chat, so there is no request signature
   * to check and no expiry; Edge still confirms that the address belongs to the name (check 1).
   */
  mode?: 'request' | 'send'
  onPaid: (signature: string, request: PayRequest) => Promise<void>
  paidSignature: string | undefined
  /**
   * The name the recipient chose for friends, when the chat's confirmed @name is this request's: the
   * card then says "To <name>" with the @name beside it, quieter.
   */
  recipientName?: string
  request: PayRequest
}) {
  return (
    <MoneyLookScope>
      <PayUiVerifiedRequestInner {...props} />
    </MoneyLookScope>
  )
}

function PayUiVerifiedRequestInner({
  mode = 'request',
  onPaid,
  paidSignature,
  recipientName,
  request,
}: {
  mode?: 'request' | 'send'
  onPaid: (signature: string, request: PayRequest) => Promise<void>
  paidSignature: string | undefined
  recipientName?: string
  request: PayRequest
}) {
  const sending = mode === 'send'
  const wallet = useMobileWallet()
  const copy = useCopy(PAY_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const connection = useWalletConnect(wallet.connect)
  const { client, cluster } = useAppCluster()
  const appCluster = cluster.id === 'solana:mainnet' ? 'mainnet-beta' : cluster.id === 'solana:devnet' ? 'devnet' : null
  const sameNetwork = appCluster === request.cluster
  const practice = request.cluster === 'devnet'
  const name = `@${request.handle}`
  const [stage, setStage] = useState<Stage>('idle')
  const [problem, setProblem] = useState<string | null>(null)
  const [signature, setSignature] = useState<string | null>(null)
  // An unpaid request is a payment review: kept out of screenshots and recordings while it is on screen.
  const shieldId = useId()
  useShieldWhile(!paidSignature && !signature, `pay-review:${shieldId}`)
  const [stillWaiting, setStillWaiting] = useState(false)
  const [knowsRecipient, setKnowsRecipient] = useState(false)
  const [paidBefore] = useState(() => hasPaidBefore(request.recipient))
  const [known] = useState(() => knownRecipients())
  const [paidAt] = useState(() => addressPaidFor(request.handle))
  const busy = stage !== 'idle'
  const expired = !sending && isExpired(request)

  const proof = useQuery({
    enabled: !sending,
    queryFn: () => verifyRequestProof(request),
    queryKey: ['request-proof', request.requestId, request.proof],
    staleTime: Infinity,
  })
  const bound = useQuery({
    queryFn: ({ signal }) => isWalletBoundTo(request.handle, request.recipient, signal),
    queryKey: ['request-bound', request.handle, request.recipient],
    retry: 1,
    staleTime: 30_000,
  })
  // The `.skr` name is resolved again right before paying, never taken from the message (check 2).
  const skr = useQuery({
    enabled: request.skr !== undefined,
    queryFn: ({ signal }) => fetchSeekerIdentity(request.handle, signal),
    queryKey: ['seeker-identity', request.handle],
    staleTime: 0,
  })
  const checking = (!sending && proof.isPending) || bound.isPending || (request.skr !== undefined && skr.isPending)
  const problems = checking
    ? []
    : checkRequest(
        {
          bound: bound.isError ? null : (bound.data ?? null),
          // A request that never reached Edge is the phone being offline, not Edge refusing.
          offline: bound.error instanceof EdgeUnreachableError,
          currentSkr: request.skr === undefined || skr.isError ? undefined : (skr.data?.skr ?? null),
          expired,
          handle: request.handle,
          known,
          paidAt,
          paidBefore,
          proofValid: sending || proof.data === true,
          recipient: request.recipient,
          requestSkr: request.skr,
        },
        copy.checks,
      )
  const blocked = checking || problems.some((item) => item.blocks)
  const needsExtraStep = problems.some((item) => item.check === 'first' || item.check === 'changed')
  const verdict = strongestState(problems)

  const quote = useQuery({
    enabled: Boolean(wallet.account) && sameNetwork && !blocked && !paidSignature && !signature,
    queryFn: () => quotePayment(client, request, wallet.account!.address),
    queryKey: ['payment-quote', request.requestId, wallet.account?.address],
    staleTime: 20_000,
  })
  const quoteProblem = quote.data?.notEnough
    ? notEnoughText(quote.data.notEnough, copy.problems, lang)
    : quote.data?.simulationError
      ? copy.simulationFailed
      : quote.isError
        ? copy.quoteFailed
        : null
  useEffect(() => {
    if (quote.data?.simulationError) console.warn('Payment simulation failed:', quote.data.simulationError)
    if (quote.error) console.warn('Payment quote failed:', formatError(quote.error))
  }, [quote.data?.simulationError, quote.error])

  /** The chain's verdict on a signature the usual wait did not settle: still possible, or never. */
  async function settle(sent: string) {
    const lastValid = pendingPayments.get(request.requestId)?.lastValidBlockHeight
    return settleSignature(client, sent, lastValid === undefined ? null : BigInt(lastValid))
  }

  /** `known` is a verdict already read from the chain; 'waiting' or none means the usual wait first. */
  async function finish(sent: string, known?: SignatureVerdict) {
    setStage('confirming')
    let verdict = known
    if (verdict === undefined || verdict === 'waiting') {
      const confirmation = await waitForConfirmation(client, sent)
      verdict = confirmation === 'timeout' ? await settle(sent) : confirmation
    }
    if (verdict === 'failed') {
      pendingPayments.clear(request.requestId)
      setProblem(copy.notAccepted)
      return
    }
    if (verdict === 'expired') {
      // The payment can no longer arrive: the button to pay comes back.
      pendingPayments.clear(request.requestId)
      setSignature(null)
      setProblem(copy.notLanded)
      return
    }
    if (verdict === 'waiting') {
      setProblem(copy.notConfirmedYet)
      return
    }
    rememberRecipient(request.recipient, request.handle)
    pendingPayments.clear(request.requestId)
    setStage('sending-receipt')
    await onPaid(sent, request)
  }

  // After a restart: a payment that waited for the wallet is found on the chain before anything else.
  async function reconcile() {
    setProblem(null)
    setStage('checking')
    try {
      const found = await reconcilePendingPayment(client, request, pendingPayments)
      setStillWaiting(found === 'waiting')
      if (found && found !== 'waiting') {
        setSignature(found)
        await finish(found)
      }
    } catch (error) {
      console.warn('Checking the pending payment failed:', formatError(error))
      setStillWaiting(true)
      setProblem(copy.earlierUnchecked)
    } finally {
      setStage('idle')
    }
  }

  const reconciled = useRef(false)
  useEffect(() => {
    if (reconciled.current || !sameNetwork || paidSignature || !pendingPayments.get(request.requestId)) return
    reconciled.current = true
    void reconcile()
    // Runs once per card, on the first render that can check the chain.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sameNetwork, paidSignature])

  async function pay() {
    if (!wallet.account || busy || blocked || (needsExtraStep && !knowsRecipient)) return
    setProblem(null)
    setStage('signing')
    let sent: string
    try {
      sent = await executePayment({
        account: wallet.account,
        client,
        getTransactionSigner: wallet.getTransactionSigner,
        onLookingOnNetwork: () => setStage('checking'),
        pending: pendingPayments,
        request,
      })
    } catch (error) {
      setProblem(paymentProblem(error, copy.problems, lang))
      setStage('idle')
      return
    }
    // From here the wallet has sent the payment: a failure is about checking it, not about paying.
    setSignature(sent)
    try {
      await finish(sent)
    } catch (error) {
      console.warn('Checking the payment failed:', formatError(error))
      setProblem(copy.problems.checkLater)
    } finally {
      setStage('idle')
    }
  }

  async function checkAgain() {
    if (busy) return
    if (!signature) {
      await reconcile()
      return
    }
    setProblem(null)
    try {
      // A look at the chain first: a payment that can no longer arrive says so at once.
      await finish(signature, await settle(signature))
    } catch (error) {
      console.warn('Checking the payment failed:', formatError(error))
      setProblem(copy.problems.checkLater)
    } finally {
      setStage('idle')
    }
  }

  const amountShown = `${formatTokenAmount(request.amount, lang)} ${request.currency}`
  const feeText = quote.data
    ? `≈ ${formatTokenAmount(fromBaseUnits(quote.data.feeLamports, 9), lang)} SOL`
    : copy.feeBeforeApprove
  const networkText = practice ? `Solana · ${copy.practiceShort}` : 'Solana'
  const skrShown = skr.data?.skr && skr.data.skr === request.skr ? ` · ${skr.data.skr}` : ''
  const stageText: Record<Exclude<Stage, 'idle'>, string> = {
    checking: copy.stage.checking,
    confirming: copy.stage.confirming,
    'sending-receipt': copy.stage.sendingReceipt,
    signing: copy.stage.signing,
  }
  // Addresses wait under (i), ready to check and copy; the card names the person.
  const details: InfoRow[] = [
    { label: copy.to, value: name },
    { label: copy.addressOf(name), value: request.recipient },
    ...(wallet.account ? [{ label: copy.yourAddress, value: wallet.account.address }] : []),
    { label: copy.network, value: networkText },
    { label: copy.networkFee, value: feeText },
  ]
  const accountExtra =
    quote.data && quote.data.accountLamports > 0n
      ? copy.openAccount(request.currency, name, formatTokenAmount(fromBaseUnits(quote.data.accountLamports, 9), lang))
      : null
  const payLocked =
    busy ||
    blocked ||
    !quote.data ||
    Boolean(quoteProblem) ||
    (needsExtraStep && !knowsRecipient) ||
    verdict === 'danger'

  return (
    <Card style={[styles.card, sending ? styles.whole : null]}>
      <View style={styles.header}>
        <Icon color={palette.accentText} filled name={sending ? 'paper-plane-tilt' : 'shield-check'} size={20} />
        {/* Two lines: the term is long in some languages ("Pārbaudīts pieprasījums"), and it is never cut. */}
        <Txt numberOfLines={2} style={styles.flex} variant="callout" weight={700}>
          {sending ? copy.send.title : copy.verifiedRequest}
        </Txt>
        <InfoButton
          accessibilityLabel={sending ? copy.send.details : copy.requestDetails}
          body={`${sending ? copy.send.body(name) : copy.verifiedBody(name)}${practice ? ` ${copy.practiceValue}` : ''}`}
          rows={details}
          title={sending ? copy.send.title : copy.verifiedRequest}
        />
      </View>

      <View style={styles.amount}>
        <Txt tabular variant="title1">
          {amountShown}
        </Txt>
        {practice ? (
          <Txt tone="secondary" variant="subhead">
            {copy.practiceShort}
          </Txt>
        ) : (
          <PayUiFiatLine amount={request.amount} currency={request.currency} />
        )}
        {/* The recipient is a name, never a raw address; the address waits under (i). With a
            name, the @name Edge confirmed stays beside it, quieter: who gets the money matters. */}
        <Txt variant="subhead" weight={600}>
          {copy.toName(recipientName ?? name)}
          {recipientName ? <Txt color={palette.text3} variant="subhead">{` ${name}`}</Txt> : null}
          {skrShown}
        </Txt>
      </View>

      {paidSignature ? (
        <PayUiLine text={copy.paid} tone="calm" />
      ) : !sameNetwork ? (
        // Which money the request is in stands under the amount; the button carries the action.
        <View style={styles.body}>
          <ClusterUiPracticeFix
            info={practice ? undefined : { body: copy.wrongNetworkReal, title: copy.verifiedRequest }}
            to={practice ? 'practice' : 'real'}
          />
        </View>
      ) : (
        <View style={styles.body}>
          {checking ? <PayUiLine text={copy.checking} tone="quiet" /> : null}
          {problems.map((item) => (
            <PayUiLine key={item.check} text={item.text} tone={CHECK_TONE[item.state]} />
          ))}
          {busy ? <PayUiLine text={stageText[stage as Exclude<Stage, 'idle'>]} tone="quiet" /> : null}
          {problem ? <PayUiLine text={problem} tone="danger" /> : null}
          {connection.problem && !wallet.account ? (
            <PayUiLine info={connection.problemInfo} text={connection.problem} tone="caution" />
          ) : null}
          {!blocked && quoteProblem && !busy ? <PayUiLine text={quoteProblem} tone="caution" /> : null}
          {!blocked && quote.data && !quoteProblem ? (
            <PayUiFacts
              rows={[
                { label: copy.amount, value: amountShown },
                { label: copy.networkFee, value: feeText },
                { label: copy.network, value: networkText },
              ]}
            />
          ) : null}
          {!blocked && quote.data && !quoteProblem && !signature ? (
            <Txt tone="secondary" variant="footnote">
              {copy.noUndo}
            </Txt>
          ) : null}
          {accountExtra && !blocked && !quoteProblem ? (
            <Txt tone="secondary" variant="footnote">
              {accountExtra}
            </Txt>
          ) : null}
          {needsExtraStep && !blocked && !signature ? (
            <PayUiCheckbox
              checked={knowsRecipient}
              label={sending ? copy.send.knowRecipient(name) : copy.knowRecipient(name)}
              onChange={setKnowsRecipient}
            />
          ) : null}
          {problems.some((item) => item.check === 'unchecked') ? (
            <Button icon="arrow-clockwise" kind="secondary" onPress={() => void bound.refetch()}>
              {copy.tryAgain}
            </Button>
          ) : blocked && !checking ? null : !wallet.account ? (
            <Button icon="wallet" loading={connection.connecting} onPress={() => void connection.connect()}>
              {copy.connectWallet}
            </Button>
          ) : (signature || stillWaiting) && !busy ? (
            <Button icon="arrow-clockwise" kind="secondary" onPress={() => void checkAgain()}>
              {copy.checkAgain}
            </Button>
          ) : (
            <Button disabled={payLocked} kind="money" loading={busy} onPress={() => void pay()}>
              {sending ? copy.send.button(amountShown) : copy.pay(amountShown)}
            </Button>
          )}
          <Txt align="center" tone="tertiary" variant="footnote">
            {wallet.account ? copy.walletShows : sending ? copy.send.connectToSend : copy.connectToPay}
          </Txt>
        </View>
      )}
    </Card>
  )
}

const styles = StyleSheet.create({
  amount: { gap: 2 },
  body: { gap: space[2] },
  card: { alignSelf: 'flex-start', gap: space[3], width: '92%' },
  flex: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  whole: { alignSelf: 'stretch', width: '100%' },
})
