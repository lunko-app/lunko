import Ionicons from '@expo/vector-icons/Ionicons'
import { useQuery } from '@tanstack/react-query'
import { useMobileWallet } from '@wallet-ui/react-native-kit'
import { Button } from 'heroui-native/button'
import { Chip } from 'heroui-native/chip'
import { useEffect, useRef, useState } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'

import { fetchSeekerIdentity, isWalletBoundTo } from '@/features/account/data-access/edge-account'
import { BOT_LABEL } from '@/features/chats/util/bot-lines'
import { shortAddress } from '@/features/chats/util/chat-links'
import { waitForConfirmation } from '@/features/chats/util/practice-receipt'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { formatClock } from '@/features/market/util/format'
import {
  hasPaidBefore,
  knownRecipients,
  pendingPayments,
  rememberRecipient,
} from '@/features/pay/data-access/pending-payments'
import { formatUah, useFiatEstimate } from '@/features/pay/data-access/use-fiat-estimate'
import { executePayment, quotePayment, reconcilePendingPayment } from '@/features/pay/util/execute-payment'
import { fromBaseUnits, isExpired, type PayRequest } from '@/features/pay/util/pay-request'
import { notEnoughText, paymentProblem } from '@/features/pay/util/payment-problem'
import { type CheckState, checkRequest, strongestState } from '@/features/pay/util/request-checks'
import { verifyRequestProof } from '@/features/pay/util/verify-pay-request'
import { ShellUiInfo, type ShellUiInfoRow } from '@/features/shell/ui/shell-ui-info'
import { WalletUiConnectButton } from '@/features/wallet/ui/wallet-ui-connect-button'
import { formatError } from '@/features/wallet/util/format-error'

type Stage = 'idle' | 'signing' | 'checking' | 'confirming' | 'sending-receipt'

const STAGE_TEXT: Record<Exclude<Stage, 'idle'>, string> = {
  // The wallet stopped without an answer; paying again waits until this payment can no longer arrive.
  checking: 'Checking whether the payment went through…',
  confirming: 'Sent. Waiting for the network to confirm…',
  'sending-receipt': 'Confirmed. Sending the receipt…',
  signing: 'Approve the payment in your wallet…',
}

const STATE_LOOK: Record<
  CheckState,
  { box: string; text: string; icon: keyof typeof Ionicons.glyphMap; color: string }
> = {
  caution: {
    box: 'bg-amber-50 dark:bg-amber-950',
    color: '#B45309',
    icon: 'alert-circle-outline',
    text: 'text-amber-800 dark:text-amber-200',
  },
  danger: {
    box: 'bg-red-50 dark:bg-red-950',
    color: '#B91C1C',
    icon: 'warning-outline',
    text: 'text-red-800 dark:text-red-200',
  },
  quiet: {
    box: 'bg-neutral-100 dark:bg-neutral-800',
    color: '#6B7280',
    icon: 'time-outline',
    text: 'text-neutral-700 dark:text-neutral-300',
  },
}

function Line({ state, text }: { state: CheckState; text: string }) {
  const look = STATE_LOOK[state]
  return (
    <View className={`flex-row items-center gap-2 rounded-xl px-3 py-2 ${look.box}`}>
      <Ionicons color={look.color} name={look.icon} size={18} />
      <Text className={`flex-1 text-sm ${look.text}`}>{text}</Text>
    </View>
  )
}

/**
 * A Verified Request in a chat (FINANCE «Перевірений запит»): the recipient's wallet signed every
 * field, Edge confirms that the address belongs to the name, and the checks run before the wallet
 * opens. The person approves in the wallet; the app never signs. The receipt goes back to the chat
 * only after the network confirms the payment (A-06).
 */
export function PayUiVerifiedRequest({
  fromBot,
  onPaid,
  paidSignature,
  request,
}: {
  fromBot: boolean
  onPaid: (signature: string, request: PayRequest) => Promise<void>
  paidSignature: string | undefined
  request: PayRequest
}) {
  const wallet = useMobileWallet()
  const { client, cluster } = useAppCluster()
  const appCluster = cluster.id === 'solana:mainnet' ? 'mainnet-beta' : cluster.id === 'solana:devnet' ? 'devnet' : null
  const sameNetwork = appCluster === request.cluster
  const practice = request.cluster === 'devnet'
  const name = `@${request.handle}`
  const [stage, setStage] = useState<Stage>('idle')
  const [problem, setProblem] = useState<string | null>(null)
  const [signature, setSignature] = useState<string | null>(null)
  const [stillWaiting, setStillWaiting] = useState(false)
  const [knowsRecipient, setKnowsRecipient] = useState(false)
  const [paidBefore] = useState(() => hasPaidBefore(request.recipient))
  const [known] = useState(() => knownRecipients())
  const busy = stage !== 'idle'
  const expired = isExpired(request)
  const fiat = useFiatEstimate(request.currency, request.amount)

  const proof = useQuery({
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
  const checking = proof.isPending || bound.isPending || (request.skr !== undefined && skr.isPending)
  const problems = checking
    ? []
    : checkRequest({
        bound: bound.isError ? null : (bound.data ?? null),
        currentSkr: request.skr === undefined || skr.isError ? undefined : (skr.data?.skr ?? null),
        expired,
        handle: request.handle,
        known,
        paidBefore,
        proofValid: proof.data === true,
        recipient: request.recipient,
        requestSkr: request.skr,
      })
  const blocked = checking || problems.some((item) => item.blocks)
  const needsExtraStep = problems.some((item) => item.check === 'first')
  const verdict = strongestState(problems)

  const quote = useQuery({
    enabled: Boolean(wallet.account) && sameNetwork && !blocked && !paidSignature && !signature,
    queryFn: () => quotePayment(client, request, wallet.account!.address),
    queryKey: ['payment-quote', request.requestId, wallet.account?.address],
    staleTime: 20_000,
  })
  const quoteProblem = quote.data?.notEnough
    ? notEnoughText(quote.data.notEnough)
    : quote.data?.simulationError
      ? 'The network says this payment would not go through right now. Try again in a minute.'
      : quote.isError
        ? 'The app could not prepare the payment. Check the internet connection and try again.'
        : null
  useEffect(() => {
    if (quote.data?.simulationError) console.warn('Payment simulation failed:', quote.data.simulationError)
    if (quote.error) console.warn('Payment quote failed:', formatError(quote.error))
  }, [quote.data?.simulationError, quote.error])

  async function finish(sent: string) {
    setStage('confirming')
    const confirmation = await waitForConfirmation(client, sent)
    if (confirmation === 'failed') {
      pendingPayments.clear(request.requestId)
      setProblem('The network did not accept this payment.')
      return
    }
    if (confirmation === 'timeout') {
      setProblem('The network has not confirmed the payment yet. Check again in a minute.')
      return
    }
    rememberRecipient(request.recipient)
    pendingPayments.clear(request.requestId)
    setStage('sending-receipt')
    await onPaid(sent, request)
  }

  // After a restart: a payment that waited for the wallet is found on the chain before anything else (A-06).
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
      setProblem('The app could not check the earlier payment yet. Check again in a minute.')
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
      setProblem(paymentProblem(error))
      setStage('idle')
      return
    }
    // From here the wallet has sent the payment: a failure is about checking it, not about paying.
    setSignature(sent)
    try {
      await finish(sent)
    } catch (error) {
      console.warn('Checking the payment failed:', formatError(error))
      setProblem('The wallet sent the payment, but the app could not check it yet. Check again in a minute.')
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
      await finish(signature)
    } catch (error) {
      console.warn('Checking the payment failed:', formatError(error))
      setProblem('The wallet sent the payment, but the app could not check it yet. Check again in a minute.')
    } finally {
      setStage('idle')
    }
  }

  const amountText = `${request.amount} ${request.currency}`
  const feeText = quote.data ? `${fromBaseUnits(quote.data.feeLamports, 9)} SOL` : 'Shown before you approve'
  const networkText = practice ? 'Solana · Practice money, no real value' : 'Solana'
  // Addresses wait under (i), ready to check and copy; the card names the person (B-09).
  const details: ShellUiInfoRow[] = [
    { label: 'To', value: name },
    { label: `${name}'s address`, value: request.recipient },
    ...(wallet.account ? [{ label: 'Your address', value: wallet.account.address }] : []),
    { label: 'Network', value: networkText },
    { label: 'Network fee', value: feeText },
  ]

  return (
    <View className="w-[92%] gap-3 self-start rounded-2xl border border-neutral-200 bg-white p-4 dark:border-neutral-700 dark:bg-neutral-900">
      <View className="flex-row items-center gap-2">
        <Ionicons color="#0EA5E9" name="shield-checkmark-outline" size={20} />
        <Text className="flex-1 text-base font-semibold text-neutral-900 dark:text-white">Verified Request</Text>
        {fromBot ? (
          <Chip color="accent" size="sm" variant="soft">
            {BOT_LABEL}
          </Chip>
        ) : null}
        <ShellUiInfo
          accessibilityLabel="Request details"
          body={`${name}'s wallet signed this request, and LUNKO checks that the address belongs to ${name}.`}
          rows={details}
          title="Verified Request"
        />
      </View>

      <View className="gap-1">
        <Text className="text-3xl font-bold text-neutral-900 dark:text-white">{amountText}</Text>
        {practice ? (
          <Text className="text-sm text-neutral-600 dark:text-neutral-400">Practice money · no real value</Text>
        ) : fiat.data ? (
          <View className="flex-row flex-wrap items-center gap-x-2">
            <Text className="text-sm text-neutral-600 dark:text-neutral-400">
              {`${formatUah(fiat.data.uah)} · as of ${formatClock(fiat.data.asOf)}`}
            </Text>
            {fiat.data.attribution.map((line) => (
              <Pressable accessibilityRole="link" key={line.url} onPress={() => void Linking.openURL(line.url)}>
                <Text className="text-xs text-sky-700 underline dark:text-sky-300">{line.text}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        <Text className="text-sm text-neutral-700 dark:text-neutral-300">
          {`To ${name}${skr.data?.skr && skr.data.skr === request.skr ? ` · ${skr.data.skr}` : ''}`}
        </Text>
        {/* The recipient is a name with the short address under it, never a raw address alone. */}
        <Text className="text-xs text-neutral-500 dark:text-neutral-400">{`${shortAddress(request.recipient)} · ${networkText}`}</Text>
      </View>

      {paidSignature ? (
        <View className="flex-row items-center gap-2 rounded-xl bg-emerald-50 px-3 py-2 dark:bg-emerald-950">
          <Ionicons color="#047857" name="checkmark-circle" size={18} />
          <Text className="flex-1 text-sm font-semibold text-emerald-800 dark:text-emerald-200">
            Paid · the receipt is in the chat
          </Text>
        </View>
      ) : !sameNetwork ? (
        <Line
          state="quiet"
          text={
            practice
              ? 'This request is in practice money, and the app is set to real money.'
              : 'This request is in real money, and the app is set to practice money.'
          }
        />
      ) : (
        <View className="gap-2">
          {checking ? <Line state="quiet" text="Checking the request…" /> : null}
          {problems.map((item) => (
            <Line key={item.check} state={item.state} text={item.text} />
          ))}
          {busy ? <Line state="quiet" text={STAGE_TEXT[stage as Exclude<Stage, 'idle'>]} /> : null}
          {problem ? <Line state="danger" text={problem} /> : null}
          {!blocked && quoteProblem && !busy ? <Line state="caution" text={quoteProblem} /> : null}
          {!blocked && quote.data && !quoteProblem ? (
            <Text className="text-sm text-neutral-700 dark:text-neutral-300">
              {`You send ${amountText} to ${name}. ${name} receives ${amountText}. Network fee ≈ ${feeText}.` +
                (quote.data.accountLamports > 0n
                  ? ` Opening ${name}'s ${request.currency} account adds ${fromBaseUnits(quote.data.accountLamports, 9)} SOL.`
                  : '')}
            </Text>
          ) : null}
          {needsExtraStep && !blocked && !signature ? (
            <Pressable
              accessibilityRole="checkbox"
              accessibilityState={{ checked: knowsRecipient }}
              className="flex-row items-center gap-2"
              onPress={() => setKnowsRecipient((value) => !value)}
            >
              <Ionicons
                color={knowsRecipient ? '#0EA5E9' : '#6B7280'}
                name={knowsRecipient ? 'checkbox' : 'square-outline'}
                size={20}
              />
              <Text className="flex-1 text-sm text-neutral-800 dark:text-neutral-200">
                {`I know ${name} and expect this request`}
              </Text>
            </Pressable>
          ) : null}
          {problems.some((item) => item.check === 'unchecked') ? (
            <Button variant="outline" onPress={() => void bound.refetch()}>
              Try again
            </Button>
          ) : blocked && !checking ? null : !wallet.account ? (
            <WalletUiConnectButton connect={wallet.connect}>Connect wallet</WalletUiConnectButton>
          ) : (signature || stillWaiting) && !busy ? (
            <Button variant="outline" onPress={() => void checkAgain()}>
              Check again
            </Button>
          ) : (
            <Button
              isDisabled={
                busy ||
                blocked ||
                !quote.data ||
                Boolean(quoteProblem) ||
                (needsExtraStep && !knowsRecipient) ||
                verdict === 'danger'
              }
              onPress={() => void pay()}
            >
              {`Pay ${amountText}`}
            </Button>
          )}
        </View>
      )}
    </View>
  )
}
