import type { Address } from '@solana/kit'
import { useState } from 'react'

import { useShieldWhile } from '@/adapters/screen-shield'
import { StyleSheet, TextInput, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { pendingPayments, sendDrafts } from '@/features/pay/data-access/pending-payments'
import { PAY_COPY } from '@/features/pay/pay-copy'
import { PayUiFiatLine, PayUiLine } from '@/features/pay/ui/pay-ui-parts'
import { PayUiVerifiedRequest } from '@/features/pay/ui/pay-ui-verified-request'
import { currencyOfMint, mintOf, PAY_DECIMALS } from '@/features/pay/util/pay-assets'
import {
  fromBaseUnits,
  newReference,
  newRequestId,
  type PayCluster,
  type PayCurrency,
  type PayRequest,
} from '@/features/pay/util/pay-request'
import { useAmountEdit } from '@/features/swap/ui/use-amount-edit'
import { cleanAmountInput, toUnits } from '@/features/swap/util/swap-amount'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Segmented } from '@/ui/controls'
import { KIT_COPY } from '@/ui/kit-copy'
import { radius, space, usePalette } from '@/ui/look'
import { Sheet } from '@/ui/sheet'
import { textStyle, Txt } from '@/ui/text'

// "Send money" from a chat: contact → amount → review → the wallet. The
// address is the one the person shared in this chat on their own tap; Edge never lists an address
// by name, so without it the sheet asks for it in the chat. The review is the Verified Request card
// in its `send` mode: the same checks, fee and wallet path as paying a request.

function startingCurrency(
  payCluster: PayCluster,
  currencies: readonly PayCurrency[],
  preferredMint?: string | null,
): PayCurrency {
  if (!preferredMint) return 'USDC'
  const matched =
    preferredMint === 'So11111111111111111111111111111111111111112' ? 'SOL' : currencyOfMint(payCluster, preferredMint)
  return matched && currencies.includes(matched) ? matched : 'USDC'
}
/** USDC first; SKR only with real money. */
function currenciesOn(cluster: PayCluster): PayCurrency[] {
  return (['USDC', 'SOL', 'SKR'] as const).filter((currency) => mintOf(cluster, currency) !== undefined)
}

export function PayUiSendSheet({
  initialAmount,
  onAsk,
  onClose,
  onSent,
  open,
  peerHandle,
  peerInboxId,
  peerName,
  preferredMint,
  sharedAddress,
}: {
  /** Optional positive amount from a chat money command (`надішли 5 USDC`) to open on the review card. */
  initialAmount?: string | null
  /** Sends the ask for a wallet address into the chat. */
  onAsk: () => Promise<void>
  onClose: () => void
  /** Sends the payment notice into the chat once the network confirmed the transfer. */
  onSent: (signature: string, request: PayRequest) => Promise<void>
  open: boolean
  /** The @name Edge confirmed for this chat, without the @. */
  peerHandle: string
  /** The name the person chose for friends, when they have one besides the @name. */
  peerName?: string
  peerInboxId: string
  /** Optional mint from a Living Card's "Send" action to preselect SOL, USDC or SKR. */
  preferredMint?: string | null
  /** The newest address the other person shared in this chat. */
  sharedAddress: string | null
}) {
  const copy = useCopy(PAY_COPY)
  // The send sheet holds the payment review: out of screenshots and recordings while it is open.
  useShieldWhile(open, 'pay-send-sheet')
  const kitCopy = useCopy(KIT_COPY)
  const lang = useUiLanguage()
  const palette = usePalette()
  const { cluster } = useAppCluster()
  const payCluster: PayCluster = cluster.id === 'solana:mainnet' ? 'mainnet-beta' : 'devnet'
  const currencies = currenciesOn(payCluster)
  const name = `@${peerHandle}`
  const startCurrency = startingCurrency(payCluster, currencies, preferredMint)
  const [currency, setCurrency] = useState<PayCurrency>(startCurrency)
  // A chat money command's amount fills the field only when the currency carries it exactly.
  const [amountText, setAmountText] = useState(() =>
    initialAmount && toUnits(initialAmount, PAY_DECIMALS[startCurrency]) !== null
      ? cleanAmountInput(initialAmount, PAY_DECIMALS[startCurrency], lang)
      : '',
  )
  /** A pasted amount the field did not take: it reads two ways in the person's language. */
  const [pasteRefused, setPasteRefused] = useState(false)
  const onAmountText = useAmountEdit(amountText, PAY_DECIMALS[currency], lang, (text, refused) => {
    setPasteRefused(refused)
    setAmountText(text)
  })
  const [tried, setTried] = useState(false)
  const [asking, setAsking] = useState(false)
  const [asked, setAsked] = useState(false)
  const [askFailed, setAskFailed] = useState(false)
  // A transfer that went to the wallet before a restart comes back as it was;
  // a chat money command with a shared address opens directly on the review card.
  const [request, setRequest] = useState<PayRequest | null>(() => {
    const waiting = sendDrafts.waiting(peerInboxId)
    if (waiting) return waiting
    if (!open || !initialAmount || !sharedAddress) return null
    const startUnits = toUnits(initialAmount, PAY_DECIMALS[startCurrency])
    const startMint = mintOf(payCluster, startCurrency)
    if (startUnits === null || startUnits <= 0n || startMint === undefined) return null
    const made: PayRequest = {
      amount: fromBaseUnits(startUnits, PAY_DECIMALS[startCurrency]),
      cluster: payCluster,
      currency: startCurrency,
      handle: peerHandle,
      mint: startMint as Address | null,
      proof: '',
      recipient: sharedAddress as Address,
      reference: newReference(),
      requestId: newRequestId(),
    }
    sendDrafts.set(peerInboxId, made)
    return made
  })

  const units = toUnits(amountText, PAY_DECIMALS[currency])
  const amount = units !== null && units > 0n ? fromBaseUnits(units, PAY_DECIMALS[currency]) : null
  // A shared address replaced in the chat since the draft was made is not this person's anymore.
  const draftStale = request !== null && sharedAddress !== null && request.recipient !== sharedAddress
  const waitingInWallet = request !== null && pendingPayments.get(request.requestId) !== undefined

  function close() {
    // A transfer that never reached the wallet is dropped; one the wallet may have sent stays, and
    // so does a confirmed one whose receipt is still to go out.
    if (request && !pendingPayments.get(request.requestId) && !sendDrafts.get(peerInboxId)?.signature) {
      sendDrafts.clear(peerInboxId)
      setRequest(null)
    }
    setTried(false)
    onClose()
  }

  function next() {
    setTried(true)
    if (!amount || !sharedAddress) return
    const mint = mintOf(payCluster, currency)
    if (mint === undefined) return
    const made: PayRequest = {
      amount,
      cluster: payCluster,
      currency,
      handle: peerHandle,
      mint: mint as Address | null,
      // No signature: the fields were made here, from the address the person shared (see `mode`).
      proof: '',
      recipient: sharedAddress as Address,
      reference: newReference(),
      requestId: newRequestId(),
    }
    sendDrafts.set(peerInboxId, made)
    setRequest(made)
  }

  function changeAmount() {
    if (request && pendingPayments.get(request.requestId)) return
    sendDrafts.clear(peerInboxId)
    setRequest(null)
  }

  async function ask() {
    if (asking) return
    setAsking(true)
    setAskFailed(false)
    try {
      await onAsk()
      setAsked(true)
    } catch {
      setAskFailed(true)
    } finally {
      setAsking(false)
    }
  }

  return (
    // On the review the card carries the title; the sheet does not repeat it.
    <Sheet onClose={close} open={open} title={request && !draftStale ? undefined : copy.send.title}>
      {request && !draftStale ? (
        <View style={styles.body}>
          <PayUiVerifiedRequest
            mode="send"
            recipientName={peerName}
            onPaid={async (signature, paid) => {
              // The draft keeps the signature until the server has the receipt; the chat then drops it.
              sendDrafts.markSent(peerInboxId, signature)
              await onSent(signature, paid)
              setRequest(null)
              setAmountText('')
              setTried(false)
              onClose()
            }}
            paidSignature={undefined}
            request={request}
          />
          {waitingInWallet ? null : (
            <Button icon="caret-left" kind="ghost" onPress={changeAmount}>
              {copy.send.changeAmount}
            </Button>
          )}
        </View>
      ) : !sharedAddress ? (
        <View style={styles.body}>
          <Txt tone="secondary" variant="body">
            {copy.send.askBody(name)}
          </Txt>
          {asked ? <PayUiLine text={copy.send.asked(name)} tone="calm" /> : null}
          {askFailed ? <PayUiLine text={copy.problems.checkInternet} tone="caution" /> : null}
          {asked ? null : (
            <Button icon="paper-plane-tilt" loading={asking} onPress={() => void ask()}>
              {copy.send.ask}
            </Button>
          )}
        </View>
      ) : (
        <View style={styles.body}>
          <Txt variant="subhead" weight={600}>
            {copy.toName(peerName ?? name)}
            {peerName ? <Txt color={palette.text3} variant="subhead">{` ${name}`}</Txt> : null}
          </Txt>
          {currencies.length > 1 ? (
            <Segmented
              items={currencies.map((id) => ({ id, label: id }))}
              onSelect={(id) => {
                setCurrency(id)
                setPasteRefused(false)
                setAmountText((text) => cleanAmountInput(text, PAY_DECIMALS[id], lang))
              }}
              selected={currency}
            />
          ) : null}
          <View style={[styles.field, { backgroundColor: palette.sunken }]}>
            <TextInput
              accessibilityLabel={copy.send.amountHint}
              autoFocus
              inputMode="decimal"
              keyboardType="decimal-pad"
              onChangeText={onAmountText}
              placeholder="0"
              placeholderTextColor={palette.text3}
              selectionColor={palette.accent}
              style={[styles.input, textStyle('title2', 700), { color: palette.text }]}
              value={amountText}
            />
            <Txt tone="secondary" variant="bodyStrong">
              {currency}
            </Txt>
          </View>
          {payCluster === 'devnet' ? (
            <Txt tone="secondary" variant="footnote">
              {copy.practiceShort}
            </Txt>
          ) : amount ? (
            <PayUiFiatLine amount={amount} currency={currency} />
          ) : null}
          {pasteRefused ? <PayUiLine live text={kitCopy.amountUnclear} tone="caution" /> : null}
          {tried && !amount ? <PayUiLine text={copy.send.amountInvalid} tone="caution" /> : null}
          <Button disabled={!amount} onPress={next}>
            {copy.send.next}
          </Button>
        </View>
      )}
    </Sheet>
  )
}

const styles = StyleSheet.create({
  body: { gap: space[3] },
  field: {
    alignItems: 'center',
    borderRadius: radius.card,
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[4],
    paddingVertical: space[2],
  },
  input: { flex: 1, paddingVertical: space[2] },
})
