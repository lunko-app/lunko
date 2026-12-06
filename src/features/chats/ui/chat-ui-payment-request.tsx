import Ionicons from '@expo/vector-icons/Ionicons'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Button } from 'heroui-native/button'
import { Chip } from 'heroui-native/chip'
import { useState } from 'react'
import { Text, View } from 'react-native'

import { BOT_LABEL } from '@/features/chats/util/bot-lines'
import { executePracticePayment } from '@/features/chats/util/execute-practice-payment'
import { practiceCheckProblem, practicePaymentProblem } from '@/features/chats/util/practice-payment-problem'
import { waitForConfirmation } from '@/features/chats/util/practice-receipt'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { ShellUiInfo } from '@/features/shell/ui/shell-ui-info'
import type { ShellUiInfoRow } from '@/features/shell/ui/shell-ui-info'
import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'

type Stage = 'idle' | 'signing' | 'checking' | 'confirming' | 'sending-receipt'

const STAGE_TEXT: Record<Exclude<Stage, 'idle'>, string> = {
  // The wallet stopped without an answer; paying again waits until this payment can no longer arrive.
  checking: 'The wallet did not answer. Checking whether the payment went through…',
  confirming: 'Waiting for the network to confirm…',
  'sending-receipt': 'Confirmed. Sending the receipt…',
  signing: 'Approve the payment in your wallet…',
}

/**
 * A payment request in a chat, paid with practice money. The person connects a wallet and
 * approves the payment there; the app never signs for them. The receipt goes back to the chat
 * only after the network confirms the payment.
 */
export function ChatUiPaymentRequest({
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
  const { client, cluster } = useAppCluster()
  const [stage, setStage] = useState<Stage>('idle')
  const [problem, setProblem] = useState<string | null>(null)
  const [signature, setSignature] = useState<string | null>(null)
  const onPracticeNetwork = cluster.id === 'solana:devnet'
  const busy = stage !== 'idle'
  // Addresses wait under (i), ready to check and copy; the card names the person (B-09).
  const details: ShellUiInfoRow[] = [
    { label: 'To', value: fromName },
    { label: `${fromName}'s address`, value: recipient },
    ...(wallet.account ? [{ label: 'Your address', value: wallet.account.address }] : []),
    { label: 'Money', value: 'Practice money, no real value' },
    { label: 'Network fee', value: 'Your wallet shows it before you approve' },
  ]

  async function finish(sent: string) {
    setStage('confirming')
    const confirmation = await waitForConfirmation(client, sent)
    if (confirmation === 'failed') {
      setProblem('The network did not accept this payment.')
      return
    }
    if (confirmation === 'timeout') {
      setProblem('The network has not confirmed the payment yet. Check again in a minute.')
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
      setProblem(practicePaymentProblem(error))
      setStage('idle')
      return
    }
    // From here the wallet has sent the payment: a failure is about checking it, not about paying.
    setSignature(sent)
    try {
      await finish(sent)
    } catch (error) {
      setProblem(practiceCheckProblem(error))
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
      setProblem(practiceCheckProblem(error))
    } finally {
      setStage('idle')
    }
  }

  return (
    <View className="w-[92%] gap-3 self-start rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-700 dark:bg-neutral-900">
      <View className="flex-row items-center gap-2">
        <Ionicons color="#0EA5E9" name="cash-outline" size={20} />
        <Text className="flex-1 text-base font-semibold text-neutral-900 dark:text-white">Payment request</Text>
        <Chip color="accent" size="sm" variant="soft">
          {BOT_LABEL}
        </Chip>
        <ShellUiInfo accessibilityLabel="Payment details" rows={details} title="Payment request" />
      </View>

      <View className="gap-1">
        <Text className="text-3xl font-bold text-neutral-900 dark:text-white">{amountSol} SOL</Text>
        <Text className="text-sm text-neutral-600 dark:text-neutral-400">
          Practice money · no real value · to {fromName}
        </Text>
      </View>

      {paidSignature ? (
        <View className="flex-row items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 dark:bg-emerald-950">
          <Ionicons color="#047857" name="checkmark-circle" size={18} />
          <Text className="flex-1 text-sm font-semibold text-emerald-800 dark:text-emerald-200">
            Paid · the receipt is in the chat
          </Text>
        </View>
      ) : !onPracticeNetwork ? (
        <View className="flex-row items-center gap-2 rounded-xl bg-amber-50 px-3 py-2 dark:bg-amber-950">
          <Ionicons color="#B45309" name="alert-circle-outline" size={18} />
          <Text className="flex-1 text-sm text-amber-800 dark:text-amber-200">
            This request is in practice money. Switch the network to practice in Settings to pay it.
          </Text>
        </View>
      ) : (
        <View className="gap-2">
          {busy ? (
            <View className="flex-row items-center gap-2 rounded-xl bg-sky-50 px-3 py-2 dark:bg-sky-950">
              <Ionicons color="#0369A1" name="hourglass-outline" size={18} />
              <Text className="flex-1 text-sm text-sky-800 dark:text-sky-200">
                {STAGE_TEXT[stage as Exclude<Stage, 'idle'>]}
              </Text>
            </View>
          ) : null}
          {problem ? (
            <View className="flex-row items-center gap-2 rounded-xl bg-red-50 px-3 py-2 dark:bg-red-950">
              <Ionicons color="#B91C1C" name="warning-outline" size={18} />
              <Text className="flex-1 text-sm text-red-800 dark:text-red-200">{problem}</Text>
            </View>
          ) : null}
          {!wallet.account ? (
            <WalletUiConnectButton connect={wallet.connect}>Connect wallet</WalletUiConnectButton>
          ) : signature && !busy ? (
            <Button variant="outline" onPress={() => void checkAgain()}>
              Check again
            </Button>
          ) : (
            <Button isDisabled={busy} onPress={() => void pay()}>
              {`Pay ${amountSol} SOL`}
            </Button>
          )}
          <Text className="text-xs text-neutral-500 dark:text-neutral-400">
            {wallet.account
              ? 'Your wallet shows the payment for you to approve.'
              : 'Connect a wallet to pay. Your wallet shows the payment for you to approve.'}
          </Text>
        </View>
      )}
    </View>
  )
}
