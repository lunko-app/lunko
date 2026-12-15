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
import { getExplorerUrl, type SolanaClusterId, useMobileWallet } from '@/adapters/wallet'
import { useLocalSearchParams, useRouter } from 'expo-router'
import { useEffect, useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'

import {
  WALLET_NOT_SIGNED,
  WALLET_NOT_SUBMITTED,
  walletErrorCode,
} from '@/features/chats/util/execute-practice-payment'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { assertGenesis, WrongNetwork } from '@/features/cluster/data-access/genesis'
import { ClusterUiPracticeFix } from '@/features/cluster/ui/cluster-ui-practice-switch'
import { ClusterUiPracticeTag } from '@/features/cluster/ui/cluster-ui-practice-tag'
import { type TokenCardData, useTokenCard } from '@/features/market/data-access/token-card'
import { type FiatAmount, fiatFromUsd, type UsdRate, useUsdRate } from '@/features/market/data-access/use-usd-rate'
import { MarketUiLogo } from '@/features/market/ui/market-ui-parts'
import { formatFinePercent } from '@/features/market/util/format'
import { cardState, cardStateText, riskSignals } from '@/features/market/util/risk-signals'
import { isRegulatedIssuer } from '@/features/market/util/regulated-issuers'
import { PAY_COPY } from '@/features/pay/pay-copy'
import { type LineTone, PayUiCheckbox, PayUiLine, useWalletConnect } from '@/features/pay/ui/pay-ui-parts'
import { readLimit } from '@/features/pay/util/read-limit'
import { orderStateQuery, waitForOrder } from '@/features/swap/data-access/order-wait'
import { fetchSwapOrder, type SwapOrder, SwapProblem, submitSwap } from '@/features/swap/data-access/swap-edge'
import {
  checkSwapOrder,
  gateSwap,
  keepLastCheck,
  readReceived,
  type SwapCheck,
  type SwapCheckProblem,
  type SwapGate,
} from '@/features/swap/data-access/swap-guard'
import { type SwapUsdPrice, useSwapUsdPrice } from '@/features/swap/data-access/use-swap-usd'
import {
  readTokenBalance,
  SOL_RESERVE,
  type SwapToken,
  useSwapBalance,
  useSwapToken,
} from '@/features/swap/data-access/use-swap-token'
import { SWAP_COPY, type SwapCopy } from '@/features/swap/swap-copy'
import { SwapUiFacts } from '@/features/swap/ui/swap-ui-facts'
import { SwapUiPicker } from '@/features/swap/ui/swap-ui-picker'
import { useAmountEdit } from '@/features/swap/ui/use-amount-edit'
import { SwapUiBalanceLine, SwapUiFiat, SwapUiShares } from '@/features/swap/ui/swap-ui-shares'
import { type RiskTick, tickFor } from '@/features/swap/util/risk-tick'
import { cleanAmountInput, formatUnits, toUnits, unitsToInput } from '@/features/swap/util/swap-amount'
import { receivedEnough, scaledAmount } from '@/features/swap/util/swap-check'
import { landingDeadline, pastDeadline } from '@/features/swap/util/swap-deadline'
import { detailsWanted, swapFacts } from '@/features/swap/util/swap-facts'
import { swapRiskLine, type SwapRiskView } from '@/features/swap/util/swap-risk-line'
import { routeOf } from '@/features/swap/util/swap-route'
import {
  fiatInputDecimals,
  fiatToTokenUnits,
  isDollarStable,
  shareUnits,
  type SwapShare,
  targetToPayInput,
  unitsToFiatInput,
  usdValue,
} from '@/features/swap/util/swap-share'
import { SOL_MINT, startingMints, type SwapSide } from '@/features/swap/util/swap-sides'
import { within } from '@/features/swap/util/time-limit'
import { isWalletClosedByPerson } from '@/features/wallet/util/wallet-errors'
import { formatError } from '@/features/wallet/util/format-error'
import { formatSol, formatSolExact } from '@/features/wallet/util/format-sol'
import { FIAT_SYMBOL, type FiatCurrency, fiatLabel } from '@/i18n/currency'
import { useCurrency } from '@/i18n/currency-store'
import { type UiLanguage, useCopy, useUiLanguage } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { KIT_COPY } from '@/ui/kit-copy'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Screen } from '@/ui/surface'
import { Txt, textStyle } from '@/ui/text'

// One swap screen for buying, selling and swapping any Solana token or tokenized stock:
// the amount given and got in the cards, then every other fact before the wallet once — the least you
// get, the network fee, the fee for a new token account, the network and the risk — and one main action
// that opens the wallet. The provider builds the transaction, so LUNKO simulates it before the facts
// are shown and again right before the wallet, and keeps the wallet closed when it does anything the
// screen did not show. The swap is public on Solana and the screen says so.
// LUNKO never signs: the wallet does.

type Stage =
  'idle' | 'quoting' | 'signing' | 'sending' | 'confirming' | 'pending' | 'placed' | 'unsure' | 'closed' | 'done'
type Outcome = 'confirmed' | 'closed' | 'returned' | 'failed' | 'expired' | 'placed' | 'unknown'
type ProblemKey =
  'declined' | 'noRoute' | 'expired' | 'unavailable' | 'failed' | 'notEnough' | 'unknown' | 'stocksUnavailableHere'
type Problem = { text: string; tone: LineTone }
/** What the screen knows of the bought token's risk; a token whose signals cannot be read asks for a tick. */
type RiskView = SwapRiskView

const QUOTE_DELAY = 450
/** An order on screen this recent is signed as shown; an older one is asked for again first. */
const FRESH_FOR = 25_000
const POLL_EVERY = 1_500
/** Long enough for a swap's last valid block to pass and be finalized. */
const POLL_FOR = 120_000
/** Once the wallet may have sent the swap, no single read holds the screen longer than this. */
const READ_LIMIT = 15_000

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

function riskView(card: { data?: TokenCardData; isError: boolean }, lang: UiLanguage): RiskView {
  if (card.data) {
    const signals = riskSignals(card.data, lang)
    return signals.every((signal) => signal.missing) ? 'unknown' : cardState(signals)
  }
  return card.isError ? 'unknown' : 'checking'
}

/** `onBack` replaces the plain back step: a chat or Lens that opened the swap gets the person back (see the route). */
export function SwapFeatureScreen({ onBack }: { onBack?: () => void } = {}) {
  const copy = useCopy(SWAP_COPY)
  const kitCopy = useCopy(KIT_COPY)
  const payCopy = useCopy(PAY_COPY)
  const lang = useUiLanguage()
  const router = useRouter()
  const queryClient = useQueryClient()
  const params = useLocalSearchParams<{
    amount?: string
    kind?: string
    mint?: string
    side?: string
    symbol?: string
    targetAmount?: string
  }>()
  const side: SwapSide = params.side === 'buy' || params.side === 'sell' ? params.side : 'swap'
  const [start] = useState(() => startingMints(side, params.mint, params.kind))
  const [fromMint, setFromMint] = useState(start[0])
  const [toMint, setToMint] = useState(start[1])
  const [amountText, setAmountText] = useState(() => (params.amount ? cleanAmountInput(params.amount, 9, lang) : ''))
  const [userTypedAmount, setUserTypedAmount] = useState(() => Boolean(params.amount))
  const [fiatText, setFiatText] = useState('')
  const [inputInFiat, setInputInFiat] = useState(false)
  /** The share chip that filled the amount; typing by hand puts its light out. */
  const [share, setShare] = useState<SwapShare | null>(null)
  /** A pasted amount the field did not take: it reads two ways in the person's language. */
  const [pasteRefused, setPasteRefused] = useState(false)
  const [picking, setPicking] = useState<'from' | 'to' | null>(null)
  const [stage, setStage] = useState<Stage>('idle')
  const [problem, setProblem] = useState<Problem | null>(null)
  const [tick, setTick] = useState<RiskTick<RiskView>>({ given: false, line: 'none' })
  const [result, setResult] = useState<{
    before: bigint | null
    deadline: bigint | null
    /** A stock order seen open: "Check again" keeps knowing it. */
    opened: boolean
    order: SwapOrder
    signature: string | null
  } | null>(null)
  const [received, setReceived] = useState<bigint | null>(null)

  const wallet = useMobileWallet()
  const { account } = wallet
  const connection = useWalletConnect(wallet.connect)
  const { client, cluster } = useAppCluster()
  const practice = cluster.id === 'solana:devnet'
  const from = useSwapToken(fromMint).data ?? null
  const to = useSwapToken(toMint).data ?? null
  const balance = useSwapBalance(account?.address, fromMint)
  // The «≈» lines are in the person's currency. In dollars a stablecoin's line would repeat its
  // amount, so it has none, not even from a price kept since the person counted in another currency.
  const currency = useCurrency()
  const rate = useUsdRate(currency)
  const fromPriced = currency !== 'usd' || !isDollarStable(fromMint)
  const toPriced = currency !== 'usd' || !isDollarStable(toMint)
  const fromPrice = useSwapUsdPrice(fromMint, fromPriced).data ?? null
  const toPrice = useSwapUsdPrice(toMint, toPriced).data ?? null
  const fromUsd = fromPriced ? fromPrice : null
  const toUsd = toPriced ? toPrice : null
  // Derived initial `You pay` amount for chat buy commands (`buy 0.1 SOL`, `buy 0.05 NVDAx`) until the person edits manually.
  const derivedTargetInput =
    !userTypedAmount && params.targetAmount && from && to
      ? targetToPayInput({
          fromDecimals: from.decimals,
          fromMint,
          fromUsd: isDollarStable(fromMint) ? 1 : (fromPrice?.priceUsd ?? null),
          lang,
          targetAmount: params.targetAmount,
          toDecimals: to.decimals,
          toUsd: isDollarStable(toMint) ? 1 : (toPrice?.priceUsd ?? null),
        })
      : null
  const effectiveAmountText = userTypedAmount ? amountText : (derivedTargetInput ?? amountText)
  const available = balance.data ?? null
  const spendable = available === null ? null : fromMint === SOL_MINT ? available - SOL_RESERVE : available
  const canToggleFiat = Boolean(from && fromPriced && fromUsd && rate)
  const fiatMode = inputInFiat && canToggleFiat
  const units = !from
    ? null
    : share !== null
      ? shareUnits(spendable, share)
      : fiatMode
        ? fiatToTokenUnits(fiatText, from.decimals, fromUsd?.priceUsd ?? null, rate?.perUsd ?? null)
        : toUnits(effectiveAmountText, from.decimals)
  const settledUnits = useSettled(units, QUOTE_DELAY)
  const busy = stage !== 'idle' && stage !== 'done' && stage !== 'closed'

  // With a wallet connected the order carries its transaction, so the facts on screen are about
  // exactly what the wallet is asked to sign.
  const quoteKey = ['swap-quote', fromMint, toMint, settledUnits?.toString() ?? null, account?.address ?? null]
  const quote = useQuery({
    enabled: settledUnits !== null && fromMint !== toMint && stage === 'idle',
    queryFn: ({ signal }) =>
      fetchSwapOrder(
        { amount: settledUnits ?? 0n, inputMint: fromMint, outputMint: toMint, userPublicKey: account?.address },
        signal,
      ),
    queryKey: quoteKey,
    // A refusal for where the person is stays until they leave: no asking again every 15 seconds.
    refetchInterval: (query) => (isUnavailableHere(query.state.error) ? false : 15_000),
    retry: false,
    staleTime: 10_000,
  })
  const order = quote.data && units !== null && quote.data.inAmount === units ? quote.data : null

  // The transaction is simulated before its facts are shown: the network fee and the fee for a new
  // token account come from that simulation, and a transaction that does more than shown never unlocks.
  const check = useQuery({
    enabled: Boolean(account && order?.transaction) && stage === 'idle',
    placeholderData: keepLastCheck(account?.address ?? null),
    queryFn: () => {
      if (!account || !order) throw new SwapProblem('unavailable', 'no_order')
      return checkSwapOrder(client, order, account.address)
    },
    queryKey: ['swap-check', order?.transaction ?? null, account?.address ?? null],
    retry: 1,
    staleTime: 10_000,
  })
  const checked = check.data && !check.isPlaceholderData ? check.data : null
  const shown = checked?.ok ? checked : null

  // Signals for what is being bought, read for every asset; one that could not be read needs the tick. The screen
  // shows only what asks for a look (see `swapRiskLine`): SOL, a regulated stablecoin and a stock keep their
  // structural caution on their card, so buying them is never lit yellow.
  const card = useTokenCard(toMint)
  const risk = riskView(card, lang)
  const riskLine = swapRiskLine(risk, toMint === SOL_MINT || isRegulatedIssuer(toMint))
  const needsTick = risk === 'danger' || risk === 'unknown'
  // The tick belongs to the risk line it was given under: any change of the line takes it away.
  const riskTick = tickFor(tick, risk)
  if (riskTick !== tick) setTick(riskTick)
  const ack = riskTick.given
  const tooMuch = units !== null && spendable !== null && units > spendable
  const checkLine: Problem | null =
    !order?.transaction || !account || quote.isError
      ? null
      : check.isError
        ? { text: copy.checkFailed, tone: 'caution' }
        : checked && !checked.ok
          ? checkProblem(checked.problem, copy)
          : null

  function choose(mint: string) {
    setUserTypedAmount(true)
    if (picking === 'from') {
      if (mint === toMint) setToMint(fromMint)
      setFromMint(mint)
      setAmountText('')
      setFiatText('')
      setShare(null)
    } else if (picking === 'to') {
      if (mint === fromMint) setFromMint(toMint)
      setToMint(mint)
    }
    setPicking(null)
    setTick({ given: false, line: risk })
    setProblem(null)
  }

  function switchSides() {
    setUserTypedAmount(true)
    setPasteRefused(false)
    setFromMint(toMint)
    setToMint(fromMint)
    setAmountText('')
    setFiatText('')
    setShare(null)
    setTick({ given: false, line: risk })
    setProblem(null)
  }

  function typeAmount(text: string, refused: boolean) {
    setPasteRefused(refused)
    if (refused) return
    setUserTypedAmount(true)
    if (fiatMode) {
      setFiatText(text)
    } else {
      setAmountText(text)
    }
    setShare(null)
  }

  function toggleFiatMode() {
    if (!from || !canToggleFiat) return
    setUserTypedAmount(true)
    setPasteRefused(false)
    if (fiatMode) {
      setAmountText(units !== null ? unitsToInput(units, from.decimals, lang) : '')
      setInputInFiat(false)
    } else {
      setFiatText(
        unitsToFiatInput(units, from.decimals, fromUsd?.priceUsd ?? null, rate?.perUsd ?? null, currency, lang),
      )
      setInputInFiat(true)
    }
  }

  function pickShare(next: SwapShare) {
    setUserTypedAmount(true)
    setPasteRefused(false)
    const shareOf = shareUnits(spendable, next)
    if (!from || shareOf === null) return
    setAmountText(unitsToInput(shareOf, from.decimals, lang))
    setFiatText(
      unitsToFiatInput(shareOf, from.decimals, fromUsd?.priceUsd ?? null, rate?.perUsd ?? null, currency, lang),
    )
    setShare(next)
  }

  async function readStatus(
    signature: string,
    everywhere = false,
  ): Promise<'missing' | 'seen' | 'confirmed' | 'failed'> {
    const { value } = await client.rpc
      .getSignatureStatuses([signature as Signature], { searchTransactionHistory: everywhere })
      .send()
    const status = value[0]
    if (!status) return 'missing'
    if (status.err) return 'failed'
    return status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized' ? 'confirmed' : 'seen'
  }

  /** The chain's height now, read when the wallet returns; null when it cannot be read. */
  async function heightNow(): Promise<bigint | null> {
    try {
      return await within(client.rpc.getBlockHeight({ commitment: 'processed' }).send(), READ_LIMIT, null)
    } catch (error) {
      console.warn('Block height read failed:', formatError(error))
      return null
    }
  }

  async function waitForNetwork(signature: string, deadline: bigint | null): Promise<Outcome> {
    const until = Date.now() + POLL_FOR
    while (Date.now() < until) {
      await sleep(POLL_EVERY)
      try {
        const status = await readStatus(signature)
        if (status === 'confirmed' || status === 'failed') return status
        if (status === 'missing' && deadline !== null) {
          // A node behind the network may not have seen the swap yet: "it can no longer land" waits
          // until the block past the deadline is finalized, then the whole history is searched once more.
          const height = await client.rpc.getBlockHeight({ commitment: 'finalized' }).send()
          if (pastDeadline(height, deadline) && (await readStatus(signature, true)) === 'missing') return 'expired'
        }
      } catch (error) {
        console.warn('Swap status check failed:', formatError(error))
      }
    }
    return 'unknown'
  }

  /** What a confirmed swap brought, read from its transaction; null when it cannot be read. */
  async function swapReceived(placed: SwapOrder, signature: string | null): Promise<bigint | null> {
    if (!signature || !account) return null
    try {
      return await readReceived(client, signature, placed, account.address)
    } catch (error) {
      console.warn('Swap result read failed:', formatError(error))
      return null
    }
  }

  /** What a closed stock order brought: the asset's balance now against the one before signing. */
  async function orderReceived(placed: SwapOrder, before: bigint | null): Promise<bigint | null> {
    if (before === null || !account) return null
    // The network may show the balance a moment after the provider closes the order.
    for (let attempt = 0; attempt < 4; attempt += 1) {
      try {
        const raw = (await readTokenBalance(client, account.address, placed.outputMint)) - before
        const got = scaledAmount(raw, placed.uiMultiplier)
        if (raw > 0n && receivedEnough(got, placed.minOutAmount)) return got
      } catch (error) {
        console.warn('Order result read failed:', formatError(error))
      }
      await sleep(POLL_EVERY)
    }
    return null
  }

  /**
   * Watches a sent swap until the network answers; a sent swap is never called failed before that.
   * Every wait ends: what goes wrong while waiting is "not known yet", with "Check again".
   */
  async function settle(
    placed: SwapOrder,
    signature: string | null,
    before: bigint | null,
    deadline: bigint | null,
    opened: boolean,
  ) {
    setStage(placed.execution === 'async' ? 'pending' : 'confirming')
    let outcome: Outcome = 'unknown'
    try {
      if (signature && placed.execution === 'async') {
        const waited = await waitForOrder(orderStateQuery(placed, signature, deadline), {
          every: POLL_EVERY * 2,
          limit: POLL_FOR,
          opened,
          sleep,
        })
        outcome = waited.end
        setResult((current) => (current ? { ...current, opened: waited.opened } : current))
      } else if (signature) {
        outcome = await within(waitForNetwork(signature, deadline), POLL_FOR + READ_LIMIT, 'unknown')
      }
    } catch (error) {
      console.warn('Swap wait failed:', formatError(error))
      outcome = 'unknown'
    }
    void queryClient.invalidateQueries({ queryKey: ['swap-balance'] })
    void queryClient.invalidateQueries({ queryKey: ['get-balance'] })
    if (outcome === 'confirmed') {
      setReceived(await within(swapReceived(placed, signature), READ_LIMIT, null))
      setStage('done')
    } else if (outcome === 'closed') {
      // A closed order may also have been returned: "done" only with the bought asset on the balance.
      const got = await within(orderReceived(placed, before), READ_LIMIT * 2, null)
      setReceived(got)
      setStage(got === null ? 'closed' : 'done')
    } else if (outcome === 'returned') {
      // Nothing was bought and the whole input came back: closed, with nothing to show as received.
      setReceived(null)
      setStage('closed')
    } else if (outcome === 'placed' || outcome === 'unknown') {
      setStage(outcome === 'placed' ? 'placed' : 'unsure')
    } else {
      setStage('idle')
      setProblem({ text: outcome === 'failed' ? copy.failedOnChain : copy.failed, tone: 'caution' })
    }
  }

  async function swap() {
    if (!account || !order || !shown || busy) return
    setProblem(null)
    setStage('quoting')
    // The last look before the wallet: the order to sign is simulated now and held to the screen.
    let gate: SwapGate
    try {
      gate = await gateSwap({
        client,
        fetchFresh: () =>
          fetchSwapOrder({
            amount: order.inAmount,
            inputMint: fromMint,
            outputMint: toMint,
            userPublicKey: account.address,
          }),
        shown: order,
        shownCheck: shown,
        stale: Date.now() - quote.dataUpdatedAt > FRESH_FOR,
        wallet: account.address,
      })
    } catch (error) {
      setStage('idle')
      setProblem({
        text: error instanceof SwapProblem ? copy[problemKey(error, false)] : copy.checkFailed,
        tone: 'caution',
      })
      return
    }
    if (gate.kind === 'blocked') {
      setStage('idle')
      setProblem(checkProblem(gate.problem, copy))
      return
    }
    if (gate.kind === 'changed') {
      // The new terms go on screen first; the person reads them and presses again.
      queryClient.setQueryData(quoteKey, gate.order)
      queryClient.setQueryData(['swap-check', gate.order.transaction, account.address], gate.check)
      setStage('idle')
      setProblem({ text: copy.termsChanged, tone: 'caution' })
      return
    }
    const placed = gate.order
    let signature: string | null = null
    let before: bigint | null = null
    // The wallet may sign with a newer blockhash than the provider's: the chain's height when it returns
    // sets how long the swap can still land (see swap-deadline).
    let heightOnReturn: bigint | null = null
    // From the moment the wallet may send it, only the network can say the swap did not happen.
    let handedOver = false
    try {
      if (!placed.transaction) throw new SwapProblem('unavailable', 'no_transaction')
      // A swap order is a mainnet transaction: the node that read and simulated it must be on mainnet.
      await assertGenesis(client.rpc, 'mainnet', readLimit())
      // A stock order settles later: the bought asset's balance now tells afterwards what arrived.
      if (placed.execution === 'async')
        before = await readTokenBalance(client, account.address, placed.outputMint).catch(() => null)
      const transaction = getTransactionDecoder().decode(getBase64Encoder().encode(placed.transaction))
      setStage('signing')
      if (placed.submit === 'edge') {
        // A stock order is signed by the wallet only; the market maker adds its signature (contract).
        const signed = await wallet.signTransactions(transaction)
        heightOnReturn = await heightNow()
        signature = ownSignature(signed)
        setStage('sending')
        handedOver = true
        signature = (await submitSwap(getBase64EncodedWireTransaction(signed))) ?? signature
      } else {
        handedOver = true
        const bytes = await wallet.signAndSendTransaction(transaction, BigInt(placed.contextSlot ?? 0))
        heightOnReturn = await heightNow()
        signature = getBase58Decoder().decode(bytes)
      }
    } catch (error) {
      if (error instanceof WrongNetwork) {
        setStage('idle')
        setProblem({ text: payCopy.problems.wrongNetwork, tone: 'danger' })
        return
      }
      const key = problemKey(error, handedOver)
      if (key !== 'unknown') {
        setStage('idle')
        setProblem({ text: copy[key], tone: 'caution' })
        return
      }
    }
    const deadline = landingDeadline(placed.lastValidBlockHeight, heightOnReturn)
    setResult({ before, deadline, opened: false, order: placed, signature })
    await settle(placed, signature, before, deadline, false)
  }

  function recheck() {
    if (result) void settle(result.order, result.signature, result.before, result.deadline, result.opened)
  }

  const title =
    side === 'buy' && to ? copy.buyTitle(to.symbol) : side === 'sell' && from ? copy.sellTitle(from.symbol) : copy.title
  const action =
    side === 'buy' && to ? copy.buy(to.symbol) : side === 'sell' && from ? copy.sell(from.symbol) : copy.swap

  if (stage === 'done' && result && to) {
    return (
      <Done
        cluster={cluster}
        onDone={onBack ?? (() => router.back())}
        order={result.order}
        received={received}
        signature={result.signature}
        to={to}
      />
    )
  }

  return (
    <Screen
      header={
        <View style={styles.header}>
          <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={onBack ?? (() => router.back())} />
          <Txt accessibilityRole="header" numberOfLines={1} style={styles.flex} variant="title2">
            {title}
          </Txt>
          <ClusterUiPracticeTag />
        </View>
      }
      veilLight={false}
    >
      <View>
        <Card style={styles.side}>
          <View style={styles.sideHead}>
            <Txt tone="secondary" variant="subhead">
              {copy.youPay}
            </Txt>
            {canToggleFiat && from ? (
              <CurrencyInputToggle
                disabled={busy}
                label={fiatMode ? from.symbol : fiatLabel(currency)}
                onPress={toggleFiatMode}
                spoken={`${copy.youPay}: ${fiatMode ? from.symbol : fiatLabel(currency)}`}
              />
            ) : null}
          </View>
          <View style={styles.sideRow}>
            <AssetChip disabled={busy} onPress={() => setPicking('from')} token={from} />
            <AmountField
              decimals={fiatMode ? fiatInputDecimals(currency) : (from?.decimals ?? 9)}
              editable={!busy}
              label={copy.youPay}
              lang={lang}
              onChange={typeAmount}
              prefix={fiatMode ? FIAT_SYMBOL[currency] : null}
              value={fiatMode ? fiatText : effectiveAmountText}
            />
          </View>
          <SwapUiBalanceLine
            have={
              account && available !== null && from
                ? copy.have(
                    fromMint === SOL_MINT
                      ? formatSol(available, lang)
                      : `${formatUnits(available, from.decimals, lang)} ${from.symbol}`,
                  )
                : null
            }
            overrideRightText={
              fiatMode && units !== null && from ? `≈ ${formatUnits(units, from.decimals, lang)} ${from.symbol}` : null
            }
            reserve={fromMint === SOL_MINT ? formatSol(SOL_RESERVE, lang) : null}
            short={tooMuch}
            fiat={fiatLine(units, from?.decimals, fromUsd, rate, currency)}
          />
          {from && shareUnits(spendable, 25) !== null ? (
            <SwapUiShares disabled={busy} onSelect={pickShare} selected={share} />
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
          {order && to ? <GetFiat amount={fiatLine(order.outAmount, to.decimals, toUsd, rate, currency)} /> : null}
        </Card>
      </View>

      {pasteRefused ? <PayUiLine live text={kitCopy.amountUnclear} tone="caution" /> : null}
      {fromMint === toMint ? <PayUiLine text={copy.sameAsset} tone="caution" /> : null}
      {tooMuch ? <PayUiLine text={copy.notEnough} tone="caution" /> : null}
      {quote.isError && units !== null ? <PayUiLine text={quoteProblem(quote.error, copy)} tone="caution" /> : null}

      {/* An empty swap says nothing: the empty field and the dash already ask for an amount. With an order: the
          cost and the one quiet "not private" line; the rest waits behind "Details". */}
      {order && from && to ? <Facts check={check.data} connected={Boolean(account)} order={order} to={to} /> : null}

      {order ? (
        <Risk ack={ack} card={card.data} onAck={(given) => setTick({ given, line: risk })} risk={riskLine} />
      ) : null}

      {stage !== 'idle' && stage !== 'unsure' && stage !== 'closed' ? (
        <PayUiLine icon="clock" text={stageText(stage, copy)} tone="quiet" />
      ) : null}
      {problem ? (
        <PayUiLine text={problem.text} tone={problem.tone} />
      ) : checkLine && stage === 'idle' ? (
        <PayUiLine text={checkLine.text} tone={checkLine.tone} />
      ) : null}

      {stage === 'closed' ? (
        <>
          <PayUiLine text={copy.closedNeutral} tone="quiet" />
          <Button icon="wallet" kind="secondary" onPress={() => router.dismissTo('/')}>
            {copy.myFunds}
          </Button>
        </>
      ) : stage === 'unsure' || stage === 'placed' ? (
        <>
          {stage === 'unsure' ? <PayUiLine text={copy.unknown} tone="caution" /> : null}
          {result?.signature ? (
            <Button icon="arrow-clockwise" kind="secondary" onPress={recheck}>
              {copy.checkAgain}
            </Button>
          ) : (
            // Without a signature there is nothing to check again: the person looks at their money.
            <Button icon="wallet" kind="secondary" onPress={() => router.dismissTo('/')}>
              {copy.myFunds}
            </Button>
          )}
        </>
      ) : practice ? (
        // The tag by the title already says practice money; why a swap needs real money waits under (i).
        <ClusterUiPracticeFix info={{ body: copy.practice, title: copy.title }} to="real" />
      ) : !account ? (
        <>
          {connection.problem ? (
            <PayUiLine info={connection.problemInfo} text={connection.problem} tone="caution" />
          ) : null}
          <Button icon="wallet" loading={connection.connecting} onPress={() => void connection.connect()}>
            {copy.connect}
          </Button>
        </>
      ) : (
        <Button
          disabled={!order || !shown || tooMuch || fromMint === toMint || risk === 'checking' || (needsTick && !ack)}
          icon="arrows-down-up"
          kind="money"
          loading={busy}
          onPress={() => void swap()}
        >
          {action}
        </Button>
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
    if (error.code === 'unavailable_here') return 'stocksUnavailableHere'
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

/** Why the wallet stays closed after the simulation; a transaction unlike the screen is a danger. */
function checkProblem(problem: SwapCheckProblem, copy: SwapCopy): Problem {
  if (problem === 'mismatch') return { text: copy.mismatch, tone: 'danger' }
  if (problem === 'notEnough') return { text: copy.notEnoughFee, tone: 'caution' }
  if (problem === 'wouldFail') return { text: copy.wouldFail, tone: 'caution' }
  return { text: copy.checkFailed, tone: 'caution' }
}

function isUnavailableHere(error: unknown): boolean {
  return error instanceof SwapProblem && error.code === 'unavailable_here'
}

function quoteProblem(error: unknown, copy: SwapCopy): string {
  if (error instanceof SwapProblem && error.code === 'no_route') return copy.noRoute
  if (error instanceof SwapProblem && error.code === 'unavailable_here') return copy.stocksUnavailableHere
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

/** The «≈» line's figure in the person's currency, or nothing without an amount, a price or the rate. */
function fiatLine(
  units: bigint | null,
  decimals: number | undefined,
  price: SwapUsdPrice | null,
  rate: UsdRate | null,
  currency: FiatCurrency,
): FiatAmount | null {
  if (decimals === undefined || !price) return null
  const value = usdValue(units, decimals, price.priceUsd)
  return value === null ? null : fiatFromUsd(value, price, rate, currency)
}

function GetFiat({ amount }: { amount: FiatAmount | null }) {
  if (!amount) return null
  return (
    <View style={styles.getUsd}>
      <SwapUiFiat amount={amount} />
    </View>
  )
}

function CurrencyInputToggle({
  disabled,
  label,
  onPress,
  spoken,
}: {
  disabled: boolean
  label: string
  onPress: () => void
  spoken: string
}) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityLabel={spoken}
      accessibilityRole="button"
      disabled={disabled}
      hitSlop={8}
      onPress={onPress}
      style={({ pressed }) => [styles.unitToggle, { backgroundColor: palette.sunken }, pressed ? styles.pressed : null]}
    >
      <Icon color={palette.text2} name="arrows-left-right" size={14} />
      <Txt numberOfLines={1} tabular tone="secondary" variant="footnote" weight={600}>
        {label}
      </Txt>
    </Pressable>
  )
}

function AmountField({
  decimals,
  editable,
  label,
  lang,
  onChange,
  prefix,
  value,
}: {
  decimals: number
  editable: boolean
  label: string
  lang: UiLanguage
  /** The field's next text, and whether a paste was refused because it reads two ways. */
  onChange: (value: string, refused: boolean) => void
  prefix?: string | null
  value: string
}) {
  const palette = usePalette()
  const onChangeText = useAmountEdit(value, decimals, lang, onChange)
  return (
    <View style={styles.amountWrap}>
      {prefix ? (
        <Txt tabular tone={value ? 'secondary' : 'tertiary'} variant="title3" weight={700}>
          {prefix}
        </Txt>
      ) : null}
      <TextInput
        accessibilityLabel={label}
        editable={editable}
        inputMode="decimal"
        keyboardType="decimal-pad"
        onChangeText={onChangeText}
        placeholder="0"
        placeholderTextColor={palette.text3}
        selectionColor={palette.accent}
        style={[styles.amount, textStyle('title2', 700), { color: palette.text }]}
        value={value}
      />
    </View>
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

/** The facts before the wallet, folded: both fees come from the simulation, the route sits under its info. */
function Facts({
  check,
  connected,
  order,
  to,
}: {
  check: SwapCheck | undefined
  connected: boolean
  order: SwapOrder
  to: SwapToken
}) {
  const copy = useCopy(SWAP_COPY)
  const lang = useUiLanguage()
  // With no wallet or no transaction nothing was simulated, so neither fee shows a figure.
  const simulated = connected && order.transaction ? check : undefined
  const fee =
    !connected || !order.transaction
      ? copy.feeLater
      : simulated === undefined
        ? copy.feeChecking
        : simulated.ok
          ? formatSolExact(simulated.fee, lang)
          : '—'
  const newAccountFee =
    simulated?.ok && simulated.newAccountFee > 0n ? formatSolExact(simulated.newAccountFee, lang) : null
  const { details, shown } = swapFacts({
    atLeast: `${formatUnits(order.minOutAmount, to.decimals, lang)} ${to.symbol}`,
    copy,
    fee,
    // The order carries slippage in basis points and the price impact as a fraction (0.01 is 1 %).
    impact: order.priceImpactPct !== null ? formatFinePercent(order.priceImpactPct * 100, lang) : null,
    newAccountFee,
    route: routeOf(order.venues),
    slippage: order.slippageBps !== null ? formatFinePercent(order.slippageBps / 100, lang) : null,
  })
  return (
    <SwapUiFacts
      details={details}
      detailsLabel={copy.details}
      openAtFirst={detailsWanted(order)}
      publicLine={`${copy.publicLine}.`}
      publicShort={copy.publicShort}
      shown={shown}
      stockSteps={order.execution === 'async' ? copy.stockSteps : null}
    />
  )
}

/**
 * The bought token's Living Card state in one line. A danger needs the person's own tick, and
 * so do signals that could not be read: the button never unlocks on a check that did not happen.
 */
function Risk({
  ack,
  card,
  onAck,
  risk,
}: {
  ack: boolean
  card: TokenCardData | undefined
  onAck: (value: boolean) => void
  risk: RiskView
}) {
  const copy = useCopy(SWAP_COPY)
  const lang = useUiLanguage()
  if (risk === 'none') return null
  if (risk === 'checking') return <PayUiLine text={copy.riskChecking} tone="quiet" />
  const signals = card ? riskSignals(card, lang) : []
  const tone: LineTone = risk === 'unknown' ? 'caution' : risk
  return (
    <>
      <View style={styles.publicLine}>
        <View style={styles.flex}>
          <PayUiLine text={risk === 'unknown' ? copy.riskUnknown : cardStateText(risk, lang)} tone={tone} />
        </View>
        {signals.length > 0 ? (
          <InfoButton
            rows={signals.map((signal) => ({ label: signal.label, value: signal.note }))}
            size={18}
            title={copy.riskTitle}
          />
        ) : null}
      </View>
      {risk === 'danger' || risk === 'unknown' ? (
        <PayUiCheckbox checked={ack} label={risk === 'unknown' ? copy.riskAckUnknown : copy.riskAck} onChange={onAck} />
      ) : null}
    </>
  )
}

function Done({
  cluster,
  onDone,
  order,
  received,
  signature,
  to,
}: {
  cluster: { id: SolanaClusterId; url: string }
  onDone: () => void
  order: SwapOrder
  received: bigint | null
  signature: string | null
  to: SwapToken
}) {
  const copy = useCopy(SWAP_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  // What arrived as the network says; the quote's "≈" only when the transaction cannot be read.
  const got =
    received !== null
      ? copy.doneGot(`${formatUnits(received, to.decimals, lang)} ${to.symbol}`)
      : copy.doneGotAbout(`${formatUnits(order.outAmount, to.decimals, lang)} ${to.symbol}`)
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
            {got}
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
  amountWrap: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: space[1], justifyContent: 'flex-end' },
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
  getUsd: { alignItems: 'flex-end', marginTop: -space[2] },
  side: { gap: space[3] },
  sideHead: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', minHeight: 28 },
  sideRow: { alignItems: 'center', flexDirection: 'row', gap: space[3] },
  switch: { alignItems: 'center', height: space[3], justifyContent: 'center', zIndex: 1 },
  switchCircle: { borderRadius: radius.pill, borderWidth: 4 },
  unitToggle: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: space[1],
    minHeight: 28,
    paddingHorizontal: space[3],
  },
})
