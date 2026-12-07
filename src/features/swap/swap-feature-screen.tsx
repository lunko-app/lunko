import {
  getBase58Decoder,
  getBase64EncodedWireTransaction,
  getBase64Encoder,
  getSignatureFromTransaction,
  getTransactionDecoder,
  type Signature,
  type Transaction,
} from '@solana/kit'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getExplorerUrl, type SolanaClusterId, useMobileWallet } from '@wallet-ui/react-native-kit'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'

import {
  WALLET_NOT_SIGNED,
  WALLET_NOT_SUBMITTED,
  walletErrorCode,
} from '@/features/chats/util/execute-practice-payment'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { useTokenCard } from '@/features/market/data-access/token-card'
import { MarketUiLogo } from '@/features/market/ui/market-ui-parts'
import { cardState, cardStateText, riskSignals } from '@/features/market/util/risk-signals'
import { PayUiCheckbox, PayUiFacts, PayUiLine, useWalletConnect } from '@/features/pay/ui/pay-ui-parts'
import {
  fetchOrderState,
  fetchSwapOrder,
  type SwapOrder,
  SwapProblem,
  submitSwap,
} from '@/features/swap/data-access/swap-edge'
import {
  isMajor,
  SOL_RESERVE,
  type SwapToken,
  useSwapBalance,
  useSwapToken,
} from '@/features/swap/data-access/use-swap-token'
import { SWAP_COPY, type SwapCopy } from '@/features/swap/swap-copy'
import { SwapUiPicker } from '@/features/swap/ui/swap-ui-picker'
import { cleanAmountInput, formatUnits, toUnits, unitsToInput } from '@/features/swap/util/swap-amount'
import { SOL_MINT, startingMints, type SwapSide } from '@/features/swap/util/swap-sides'
import { isWalletClosedByPerson } from '@/features/wallet/util/wallet-errors'
import { formatError } from '@/features/wallet/util/format-error'
import { formatSol } from '@/features/wallet/util/format-sol'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button, IconButton, LinkText } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt, textStyle } from '@/ui/text'

// One swap screen for buying, selling and swapping any Solana token or tokenized stock (P-15 (1)(2)):
// the amount, then every fact before the wallet — what you pay, what you get, the least you get, the
// network fee, the network and the risk (M-07) — and one main action that opens the wallet. The swap
// is public on Solana and the screen says so (CLAIMS §8). LUNKO never signs: the wallet does.

type Stage = 'idle' | 'quoting' | 'signing' | 'sending' | 'confirming' | 'pending' | 'placed' | 'unsure' | 'done'
type Outcome = 'confirmed' | 'failed' | 'expired' | 'placed' | 'unknown'
type ProblemKey = 'declined' | 'noRoute' | 'expired' | 'unavailable' | 'failed' | 'notEnough' | 'unknown'

const QUOTE_DELAY = 450
/** An order on screen this recent is signed as shown; an older one is asked for again first. */
const FRESH_FOR = 25_000
const POLL_EVERY = 1_500
const POLL_FOR = 90_000

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

/** The typed amount, once the person stops typing for a moment. */
function useSettled<T>(value: T, delay: number): T {
  const [settled, setSettled] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay)
    return () => clearTimeout(timer)
  }, [delay, value])
  return settled
}

/** A swap's id is its fee payer's signature; null when the wallet does not pay the fee. */
function ownSignature(transaction: Transaction): string | null {
  try {
    return getSignatureFromTransaction(transaction)
  } catch {
    return null
  }
}

export function SwapFeatureScreen() {
  const copy = useCopy(SWAP_COPY)
  const lang = useUiLanguage()
  const router = useRouter()
  const queryClient = useQueryClient()
  const params = useLocalSearchParams<{ kind?: string; mint?: string; side?: string; symbol?: string }>()
  const side: SwapSide = params.side === 'buy' || params.side === 'sell' ? params.side : 'swap'
  const [start] = useState(() => startingMints(side, params.mint, params.kind))
  const [fromMint, setFromMint] = useState(start[0])
  const [toMint, setToMint] = useState(start[1])
  const [amountText, setAmountText] = useState('')
  const [picking, setPicking] = useState<'from' | 'to' | null>(null)
  const [stage, setStage] = useState<Stage>('idle')
  const [problem, setProblem] = useState<string | null>(null)
  const [ack, setAck] = useState(false)
  const [result, setResult] = useState<{ order: SwapOrder; signature: string | null } | null>(null)

  const wallet = useMobileWallet()
  const { account } = wallet
  const connection = useWalletConnect(wallet.connect)
  const { client, cluster } = useAppCluster()
  const practice = cluster.id === 'solana:devnet'
  const from = useSwapToken(fromMint).data ?? null
  const to = useSwapToken(toMint).data ?? null
  const balance = useSwapBalance(account?.address, fromMint)
  const units = from ? toUnits(amountText, from.decimals) : null
  const settledUnits = useSettled(units, QUOTE_DELAY)
  const busy = stage !== 'idle' && stage !== 'done'

  // With a wallet connected the order carries its transaction and the network fee, so the facts on
  // screen are exactly what the wallet is asked to sign.
  const quoteKey = ['swap-quote', fromMint, toMint, settledUnits?.toString() ?? null, account?.address ?? null]
  const quote = useQuery({
    enabled: settledUnits !== null && fromMint !== toMint && stage === 'idle',
    queryFn: ({ signal }) =>
      fetchSwapOrder(
        { amount: settledUnits ?? 0n, inputMint: fromMint, outputMint: toMint, userPublicKey: account?.address },
        signal,
      ),
    queryKey: quoteKey,
    refetchInterval: 15_000,
    retry: false,
    staleTime: 10_000,
  })
  const order = quote.data && units !== null && quote.data.inAmount === units ? quote.data : null

  // Signals for what is being bought: majors have none to read; a stock's issuer is named on its page.
  const stockTrade = order
    ? order.stock !== null
    : params.kind === 'stock' && (fromMint === params.mint || toMint === params.mint)
  const watchRisk = !isMajor(toMint) && !stockTrade
  const available = balance.data ?? null
  const spendable = available === null ? null : fromMint === SOL_MINT ? available - SOL_RESERVE : available
  const tooMuch = units !== null && spendable !== null && units > spendable

  function choose(mint: string) {
    if (picking === 'from') {
      if (mint === toMint) setToMint(fromMint)
      setFromMint(mint)
      setAmountText('')
    } else if (picking === 'to') {
      if (mint === fromMint) setFromMint(toMint)
      setToMint(mint)
    }
    setPicking(null)
    setAck(false)
    setProblem(null)
  }

  function switchSides() {
    setFromMint(toMint)
    setToMint(fromMint)
    setAmountText('')
    setAck(false)
    setProblem(null)
  }

  function fillAll() {
    if (!from || spendable === null || spendable <= 0n) return
    setAmountText(unitsToInput(spendable, from.decimals, lang))
  }

  async function readStatus(signature: string): Promise<'missing' | 'seen' | 'confirmed' | 'failed'> {
    const { value } = await client.rpc.getSignatureStatuses([signature as Signature]).send()
    const status = value[0]
    if (!status) return 'missing'
    if (status.err) return 'failed'
    return status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized' ? 'confirmed' : 'seen'
  }

  async function waitForNetwork(signature: string, lastValidBlockHeight: number | null): Promise<Outcome> {
    const until = Date.now() + POLL_FOR
    while (Date.now() < until) {
      await sleep(POLL_EVERY)
      try {
        const status = await readStatus(signature)
        if (status === 'confirmed' || status === 'failed') return status
        if (status === 'missing' && lastValidBlockHeight !== null) {
          const height = await client.rpc.getBlockHeight({ commitment: 'confirmed' }).send()
          // Past its last valid block the swap can no longer land; one more look rules out a late landing.
          if (height > BigInt(lastValidBlockHeight) && (await readStatus(signature)) === 'missing') return 'expired'
        }
      } catch (error) {
        console.warn('Swap status check failed:', formatError(error))
      }
    }
    return 'unknown'
  }

  async function waitForStockOrder(signature: string, lastValidBlockHeight: number | null): Promise<Outcome> {
    const until = Date.now() + POLL_FOR
    let placed = false
    while (Date.now() < until) {
      await sleep(POLL_EVERY * 2)
      const state = await fetchOrderState(signature, lastValidBlockHeight)
      if (state === 'closed') return 'confirmed'
      if (state === 'failed' || state === 'expired') return state
      if (state === 'open' || state === 'pendingClose') placed = true
    }
    return placed ? 'placed' : 'unknown'
  }

  /** Watches a sent swap until the network answers; a sent swap is never called failed before that. */
  async function settle(placed: SwapOrder, signature: string | null) {
    setStage(placed.execution === 'async' ? 'pending' : 'confirming')
    let outcome: Outcome = 'unknown'
    if (signature) {
      outcome =
        placed.execution === 'async'
          ? await waitForStockOrder(signature, placed.lastValidBlockHeight)
          : await waitForNetwork(signature, placed.lastValidBlockHeight)
    }
    void queryClient.invalidateQueries({ queryKey: ['swap-balance'] })
    void queryClient.invalidateQueries({ queryKey: ['get-balance'] })
    if (outcome === 'confirmed') {
      setStage('done')
    } else if (outcome === 'placed' || outcome === 'unknown') {
      setStage(outcome === 'placed' ? 'placed' : 'unsure')
    } else {
      setStage('idle')
      setProblem(outcome === 'failed' ? copy.failedOnChain : copy.failed)
    }
  }

  async function swap() {
    if (!account || !order || busy) return
    setProblem(null)
    setStage('quoting')
    let placed = order
    let signature: string | null = null
    // From the moment the wallet may send it, only the network can say the swap did not happen.
    let handedOver = false
    try {
      if (!placed.transaction || Date.now() - quote.dataUpdatedAt > FRESH_FOR) {
        const fresh = await fetchSwapOrder({
          amount: order.inAmount,
          inputMint: fromMint,
          outputMint: toMint,
          userPublicKey: account.address,
        })
        // The least the person gets was on screen: a worse price is shown again before the wallet opens.
        if (fresh.minOutAmount < order.minOutAmount) {
          queryClient.setQueryData(quoteKey, fresh)
          setStage('idle')
          setProblem(copy.priceMoved)
          return
        }
        placed = fresh
      }
      if (!placed.transaction) throw new SwapProblem('unavailable', 'no_transaction')
      const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(placed.transaction))
      setStage('signing')
      if (placed.submit === 'edge') {
        // A stock order is signed by the wallet only; the market maker adds its signature (contract).
        const signed = await wallet.signTransactions(transaction)
        signature = ownSignature(signed)
        setStage('sending')
        handedOver = true
        signature = (await submitSwap(getBase64EncodedWireTransaction(signed))) ?? signature
      } else {
        handedOver = true
        const bytes = await wallet.signAndSendTransaction(transaction, BigInt(placed.contextSlot ?? 0))
        signature = getBase58Decoder().decode(bytes)
      }
    } catch (error) {
      const key = problemKey(error, handedOver)
      if (key !== 'unknown') {
        setStage('idle')
        setProblem(copy[key])
        return
      }
    }
    setResult({ order: placed, signature })
    await settle(placed, signature)
  }

  function recheck() {
    if (result) void settle(result.order, result.signature)
  }

  const title =
    side === 'buy' && to ? copy.buyTitle(to.symbol) : side === 'sell' && from ? copy.sellTitle(from.symbol) : copy.title
  const action =
    side === 'buy' && to ? copy.buy(to.symbol) : side === 'sell' && from ? copy.sell(from.symbol) : copy.swap

  if (stage === 'done' && result && to) {
    return (
      <Done cluster={cluster} onDone={() => router.back()} order={result.order} signature={result.signature} to={to} />
    )
  }

  return (
    <Screen
      header={
        <View style={styles.header}>
          <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
          <Txt accessibilityRole="header" numberOfLines={1} style={styles.flex} variant="title2">
            {title}
          </Txt>
        </View>
      }
    >
      <View>
        <Card style={styles.side}>
          <Txt tone="secondary" variant="subhead">
            {copy.youPay}
          </Txt>
          <View style={styles.sideRow}>
            <AssetChip disabled={busy} onPress={() => setPicking('from')} token={from} />
            <AmountField
              decimals={from?.decimals ?? 9}
              editable={!busy}
              label={copy.youPay}
              onChange={setAmountText}
              value={amountText}
            />
          </View>
          {account && available !== null && from ? (
            <View style={styles.balanceRow}>
              <Txt style={styles.flex} tabular tone={tooMuch ? 'primary' : 'tertiary'} variant="footnote">
                {copy.have(
                  fromMint === SOL_MINT
                    ? formatSol(available, lang)
                    : `${formatUnits(available, from.decimals, lang)} ${from.symbol}`,
                )}
              </Txt>
              {spendable !== null && spendable > 0n && !busy ? <LinkText onPress={fillAll}>{copy.all}</LinkText> : null}
            </View>
          ) : null}
        </Card>
        <View style={styles.switch}>
          <SwitchButton disabled={busy} label={copy.switchSides} onPress={switchSides} />
        </View>
        <Card style={styles.side}>
          <Txt tone="secondary" variant="subhead">
            {copy.youGet}
          </Txt>
          <View style={styles.sideRow}>
            <AssetChip disabled={busy} onPress={() => setPicking('to')} token={to} />
            <Txt
              align="right"
              numberOfLines={1}
              style={styles.flex}
              tabular
              tone={order ? 'primary' : 'tertiary'}
              variant="title2"
            >
              {order && to ? `≈ ${formatUnits(order.outAmount, to.decimals, lang)}` : '—'}
            </Txt>
          </View>
        </Card>
      </View>

      {fromMint === toMint ? <PayUiLine text={copy.sameAsset} tone="caution" /> : null}
      {units === null && fromMint !== toMint ? <PayUiLine text={copy.enterAmount} tone="quiet" /> : null}
      {tooMuch ? <PayUiLine text={copy.notEnough} tone="caution" /> : null}
      {quote.isError && units !== null ? <PayUiLine text={quoteProblem(quote.error, copy)} tone="caution" /> : null}

      {order && from && to ? <Facts from={from} order={order} to={to} /> : null}

      {watchRisk && order ? <Risk ack={ack} mint={toMint} onAck={setAck} /> : null}

      <View style={styles.publicLine}>
        <View style={styles.flex}>
          <PayUiLine icon="eye" text={copy.publicLine} tone="quiet" />
        </View>
        <InfoButton body={copy.publicInfo} size={18} title={copy.publicInfoTitle} />
      </View>
      {stockTrade ? <PayUiLine text={copy.stockSteps} tone="quiet" /> : null}

      {stage !== 'idle' && stage !== 'unsure' ? (
        <PayUiLine icon="clock" text={stageText(stage, copy)} tone="quiet" />
      ) : null}
      {problem ? <PayUiLine text={problem} tone="caution" /> : null}

      {stage === 'unsure' || stage === 'placed' ? (
        <>
          {stage === 'unsure' ? <PayUiLine text={copy.unknown} tone="caution" /> : null}
          {result?.signature ? (
            <Button icon="arrow-clockwise" kind="secondary" onPress={recheck}>
              {copy.checkAgain}
            </Button>
          ) : null}
        </>
      ) : practice ? (
        <PayUiLine text={copy.practice} tone="caution" />
      ) : !account ? (
        <>
          {connection.problem ? <PayUiLine text={connection.problem} tone="caution" /> : null}
          <Button icon="wallet" loading={connection.connecting} onPress={() => void connection.connect()}>
            {copy.connect}
          </Button>
        </>
      ) : (
        <TradeButton
          action={action}
          busy={busy}
          disabled={!order || tooMuch || fromMint === toMint}
          mint={toMint}
          needsAck={watchRisk}
          ack={ack}
          onPress={() => void swap()}
        />
      )}

      <SwapUiPicker
        current={picking === 'from' ? fromMint : toMint}
        onClose={() => setPicking(null)}
        onPick={choose}
        open={picking !== null}
        title={copy.chooseAsset}
      />
    </Screen>
  )
}

/** What to tell the person when a swap stops; after the wallet may have sent it, only the network knows. */
function problemKey(error: unknown, handedOver: boolean): ProblemKey {
  if (error instanceof SwapProblem) {
    if (error.code === 'no_route') return 'noRoute'
    if (error.code === 'expired') return 'expired'
    if (error.code === 'unavailable') return handedOver ? 'unknown' : 'unavailable'
    // Refused by Edge or the provider before it reached the network (contract: 400 and 422).
    return 'failed'
  }
  console.warn('Swap failed:', formatError(error))
  const code = walletErrorCode(error)
  if (code === WALLET_NOT_SIGNED || isWalletClosedByPerson(error)) return 'declined'
  if (code === WALLET_NOT_SUBMITTED) return 'failed'
  if (/insufficient|not enough/i.test(formatError(error))) return 'notEnough'
  return handedOver ? 'unknown' : 'failed'
}

function quoteProblem(error: unknown, copy: SwapCopy): string {
  if (error instanceof SwapProblem && error.code === 'no_route') return copy.noRoute
  if (error instanceof SwapProblem && error.code === 'unavailable') return copy.unavailable
  return copy.quoteFailed
}

function stageText(stage: Stage, copy: SwapCopy): string {
  if (stage === 'quoting') return copy.stageQuoting
  if (stage === 'signing') return copy.stageSigning
  if (stage === 'sending') return copy.stageSending
  if (stage === 'placed') return copy.stagePending
  return copy.stageConfirming
}

/** The asset of one side: its logo and ticker; a tap opens the list to choose another. */
function AssetChip({ disabled, onPress, token }: { disabled: boolean; onPress: () => void; token: SwapToken | null }) {
  const palette = usePalette()
  const copy = useCopy(SWAP_COPY)
  return (
    <Pressable
      accessibilityLabel={token ? `${token.symbol}. ${copy.chooseAsset}` : copy.chooseAsset}
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, { backgroundColor: palette.sunken }, pressed ? styles.pressed : null]}
    >
      {token ? <MarketUiLogo image={token.image} seed={token.mint} size={28} symbol={token.symbol} /> : null}
      <Txt numberOfLines={1} style={styles.chipText} variant="bodyStrong">
        {token?.symbol ?? '…'}
      </Txt>
      <Icon color={palette.text2} name="caret-down" size={16} />
    </Pressable>
  )
}

function AmountField({
  decimals,
  editable,
  label,
  onChange,
  value,
}: {
  decimals: number
  editable: boolean
  label: string
  onChange: (value: string) => void
  value: string
}) {
  const palette = usePalette()
  return (
    <TextInput
      accessibilityLabel={label}
      editable={editable}
      inputMode="decimal"
      keyboardType="decimal-pad"
      onChangeText={(text) => onChange(cleanAmountInput(text, decimals))}
      placeholder="0"
      placeholderTextColor={palette.text3}
      selectionColor={palette.accent}
      style={[styles.amount, textStyle('title2', 700), { color: palette.text }]}
      value={value}
    />
  )
}

function SwitchButton({ disabled, label, onPress }: { disabled: boolean; label: string; onPress: () => void }) {
  const palette = usePalette()
  return (
    <View style={[styles.switchCircle, { backgroundColor: palette.raised, borderColor: palette.canvas }]}>
      <IconButton accessibilityLabel={label} icon="arrows-down-up" onPress={disabled ? () => undefined : onPress} />
    </View>
  )
}

function Facts({ from, order, to }: { from: SwapToken; order: SwapOrder; to: SwapToken }) {
  const copy = useCopy(SWAP_COPY)
  const lang = useUiLanguage()
  // Base fee for one signature plus the priority fee the provider set; known once the wallet asked.
  const fee = order.priorityFeeLamports !== null ? formatSol(order.priorityFeeLamports + 5_000n, lang) : copy.feeLater
  return (
    <PayUiFacts
      rows={[
        { label: copy.factPay, value: `${formatUnits(order.inAmount, from.decimals, lang)} ${from.symbol}` },
        { label: copy.factGet, value: `${formatUnits(order.outAmount, to.decimals, lang)} ${to.symbol}` },
        { label: copy.factAtLeast, value: `${formatUnits(order.minOutAmount, to.decimals, lang)} ${to.symbol}` },
        { label: copy.factFee, value: fee },
        { label: copy.factNetwork, value: 'Solana' },
      ]}
    />
  )
}

/** The bought token's Living Card state in one line; a danger needs the person's own tick (A-11). */
function Risk({ ack, mint, onAck }: { ack: boolean; mint: string; onAck: (value: boolean) => void }) {
  const copy = useCopy(SWAP_COPY)
  const lang = useUiLanguage()
  const card = useTokenCard(mint)
  if (!card.data) return null
  const signals = riskSignals(card.data, lang)
  const state = cardState(signals)
  return (
    <>
      <View style={styles.publicLine}>
        <View style={styles.flex}>
          <PayUiLine text={cardStateText(state, lang)} tone={state === 'calm' ? 'calm' : state} />
        </View>
        <InfoButton
          rows={signals.map((signal) => ({ label: signal.label, value: signal.note }))}
          size={18}
          title={copy.riskTitle}
        />
      </View>
      {state === 'danger' ? <PayUiCheckbox checked={ack} label={copy.riskAck} onChange={onAck} /> : null}
    </>
  )
}

function TradeButton({
  ack,
  action,
  busy,
  disabled,
  mint,
  needsAck,
  onPress,
}: {
  ack: boolean
  action: string
  busy: boolean
  disabled: boolean
  mint: string
  needsAck: boolean
  onPress: () => void
}) {
  const card = useTokenCard(mint, needsAck)
  const lang = useUiLanguage()
  const danger = needsAck && card.data ? cardState(riskSignals(card.data, lang)) === 'danger' : false
  return (
    <Button disabled={disabled || (danger && !ack)} icon="arrows-down-up" kind="money" loading={busy} onPress={onPress}>
      {action}
    </Button>
  )
}

function Done({
  cluster,
  onDone,
  order,
  signature,
  to,
}: {
  cluster: { id: SolanaClusterId; url: string }
  onDone: () => void
  order: SwapOrder
  signature: string | null
  to: SwapToken
}) {
  const copy = useCopy(SWAP_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const amount = `${formatUnits(order.outAmount, to.decimals, lang)} ${to.symbol}`
  return (
    <Screen>
      <View style={styles.done}>
        <View style={[styles.doneBadge, { backgroundColor: palette.mood.calm.tint }]}>
          <Icon color={palette.mood.calm.text} filled name="check-circle" size={40} />
        </View>
        <Txt align="center" variant="title2">
          {copy.doneTitle}
        </Txt>
        <View style={styles.doneLine}>
          <MarketUiLogo image={to.image} seed={to.mint} size={28} symbol={to.symbol} />
          <Txt tabular variant="title3">
            {copy.doneGot(amount)}
          </Txt>
        </View>
        {signature ? (
          <InfoButton
            accessibilityLabel={copy.details}
            link={{
              label: copy.viewExplorer,
              url: getExplorerUrl({
                network: { id: cluster.id, url: cluster.url },
                path: `/tx/${signature}`,
                provider: 'solana',
              }),
            }}
            rows={[{ label: copy.signature, value: signature }]}
            title={copy.details}
          />
        ) : null}
      </View>
      <Button onPress={onDone}>{copy.done}</Button>
    </Screen>
  )
}

const styles = StyleSheet.create({
  amount: { flex: 1, minHeight: 48, padding: 0, textAlign: 'right' },
  balanceRow: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  chip: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: space[2],
    maxWidth: 168,
    minHeight: 44,
    paddingLeft: space[2],
    paddingRight: space[3],
  },
  chipText: { flexShrink: 1 },
  done: { alignItems: 'center', gap: space[4], paddingTop: space[12] },
  doneBadge: { alignItems: 'center', borderRadius: 40, height: 80, justifyContent: 'center', width: 80 },
  doneLine: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  flex: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2], paddingTop: space[2] },
  pressed: { opacity: 0.8 },
  publicLine: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  side: { gap: space[3] },
  sideRow: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  switch: { alignItems: 'center', height: space[3], justifyContent: 'center', zIndex: 1 },
  switchCircle: { borderRadius: radius.pill, borderWidth: 4 },
})
