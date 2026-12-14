import { useShieldWhile } from '@/adapters/screen-shield'
import { useMobileWallet } from '@/adapters/wallet'
import { useId, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { executePracticePayment } from '@/features/chats/util/execute-practice-payment'
import { practiceCheckProblem, practicePaymentProblem } from '@/features/chats/util/practice-payment-problem'
import { waitForConfirmation } from '@/features/chats/util/practice-receipt'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { ClusterUiPracticeFix } from '@/features/cluster/ui/cluster-ui-practice-switch'
import { formatTokenAmount, PAY_COPY } from '@/features/pay/pay-copy'
import { PayUiLine, useWalletConnect } from '@/features/pay/ui/pay-ui-parts'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { MoneyLookScope, space, usePalette } from '@/ui/look'
import { type InfoRow, InfoButton } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

type Stage = 'idle' | 'signing' | 'checking' | 'confirming' | 'sending-receipt'

/**
 * A payment request in a chat, paid with practice money. The person connects a wallet and
 * approves the payment there; the app never signs for them. The receipt goes back to the chat
 * only after the network confirms the payment.
 */
export function ChatUiPaymentRequest(props: {
  amountSol: string
  fromName: string
  lamports: bigint
  onPaid: (signature: string) => Promise<void>
  paidSignature: string | undefined
  recipient: string
}) {
  return (
    <MoneyLookScope>
      <ChatUiPaymentRequestInner {...props} />
    </MoneyLookScope>
  )
}

function ChatUiPaymentRequestInner({
  amountSol,
  fromName,
  lamports,
  onPaid,
  paidSignature,
  recipient,
}: {
  amountSol: string
  fromName: string
  lamports: bigint
  onPaid: (signature: string) => Promise<void>
  paidSignature: string | undefined
  recipient: string
}) {
  const wallet = useMobileWallet()
  const copy = useCopy(PAY_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const connection = useWalletConnect(wallet.connect)
  const { client, cluster } = useAppCluster()
  const [stage, setStage] = useState<Stage>('idle')
  const [problem, setProblem] = useState<string | null>(null)
  const [signature, setSignature] = useState<string | null>(null)
  // An unpaid request is a payment review: kept out of screenshots and recordings while it is on screen.
  const shieldId = useId()
  useShieldWhile(!paidSignature && !signature, `pay-review:${shieldId}`)
  const onPracticeNetwork = cluster.id === 'solana:devnet'
  const busy = stage !== 'idle'
  // Addresses wait under (i), ready to check and copy; the card names the person.
  const details: InfoRow[] = [
    { label: copy.to, value: fromName },
    { label: copy.addressOf(fromName), value: recipient },
    ...(wallet.account ? [{ label: copy.yourAddress, value: wallet.account.address }] : []),
    { label: copy.network, value: `Solana · ${copy.practiceShort}` },
    { label: copy.networkFee, value: copy.feeBeforeApprove },
  ]
  const amountShown = `${formatTokenAmount(amountSol, lang)} SOL`
  const stageText: Record<Exclude<Stage, 'idle'>, string> = {
    checking: copy.stage.checking,
    confirming: copy.stage.confirming,
    'sending-receipt': copy.stage.sendingReceipt,
    signing: copy.stage.signing,
  }

  async function finish(sent: string) {
    setStage('confirming')
    const confirmation = await waitForConfirmation(client, sent)
    if (confirmation === 'failed') {
      setProblem(copy.notAccepted)
      return
    }
    if (confirmation === 'timeout') {
      setProblem(copy.notConfirmedYet)
      return
    }
    setStage('sending-receipt')
    await onPaid(sent)
  }

  async function pay() {
    if (!wallet.account || busy) return
    setProblem(null)
    setStage('signing')
    let sent: string
    try {
      sent = await executePracticePayment({
        account: wallet.account,
        client,
        getTransactionSigner: wallet.getTransactionSigner,
        lamports,
        onLookingOnNetwork: () => setStage('checking'),
        recipient,
      })
    } catch (error) {
      setProblem(practicePaymentProblem(error, copy.problems))
      setStage('idle')
      return
    }
    // From here the wallet has sent the payment: a failure is about checking it, not about paying.
    setSignature(sent)
    try {
      await finish(sent)
    } catch (error) {
      setProblem(practiceCheckProblem(error, copy.problems))
    } finally {
      setStage('idle')
    }
  }

  async function checkAgain() {
    if (!signature || busy) return
    setProblem(null)
    try {
      await finish(signature)
    } catch (error) {
      setProblem(practiceCheckProblem(error, copy.problems))
    } finally {
      setStage('idle')
    }
  }

  return (
    <Card style={styles.card}>
      <View style={styles.header}>
        <Icon color={palette.accentText} name="coins" size={20} />
        <Txt numberOfLines={2} style={styles.flex} variant="callout" weight={700}>
          {copy.paymentRequest}
        </Txt>
        <InfoButton
          accessibilityLabel={copy.requestDetails}
          body={copy.practiceValue}
          rows={details}
          title={copy.paymentRequest}
        />
      </View>

      <View style={styles.amount}>
        <Txt tabular variant="title1">
          {amountShown}
        </Txt>
        <Txt tone="secondary" variant="subhead">
          {copy.practiceShort}
        </Txt>
        <Txt variant="subhead" weight={600}>
          {copy.toName(fromName)}
        </Txt>
      </View>

      {paidSignature ? (
        <PayUiLine text={copy.paid} tone="calm" />
      ) : !onPracticeNetwork ? (
        // "Practice money" stands under the amount; the button carries the action.
        <View style={styles.body}>
          <ClusterUiPracticeFix to="practice" />
        </View>
      ) : (
        <View style={styles.body}>
          {busy ? <PayUiLine text={stageText[stage as Exclude<Stage, 'idle'>]} tone="quiet" /> : null}
          {problem ? <PayUiLine text={problem} tone="danger" /> : null}
          {connection.problem && !wallet.account ? (
            <PayUiLine info={connection.problemInfo} text={connection.problem} tone="caution" />
          ) : null}
          {!wallet.account ? (
            <Button icon="wallet" loading={connection.connecting} onPress={() => void connection.connect()}>
              {copy.connectWallet}
            </Button>
          ) : signature && !busy ? (
            <Button icon="arrow-clockwise" kind="secondary" onPress={() => void checkAgain()}>
              {copy.checkAgain}
            </Button>
          ) : (
            <Button disabled={busy} kind="money" loading={busy} onPress={() => void pay()}>
              {copy.pay(amountShown)}
            </Button>
          )}
          <Txt align="center" tone="tertiary" variant="footnote">
            {wallet.account ? copy.walletShows : copy.connectToPay}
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
})
