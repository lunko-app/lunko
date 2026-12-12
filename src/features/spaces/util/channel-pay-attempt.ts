import {
  WALLET_AUTHORIZATION_FAILED,
  WALLET_NOT_SIGNED,
  walletErrorCode,
} from '@/features/chats/util/execute-practice-payment'
import { EXPIRY_MARGIN_BLOCKS, walletNeverConnected } from '@/features/pay/util/execute-payment'

// One channel payment, start to end, without ever paying twice. The review screen makes one
// payment reference and keeps it. The pay button is off from the first tap until the outcome is
// known. When the outcome is not known (the wallet stopped without a clear answer, the network did
// not confirm in time, the app lost the connection), the next tap does not open the wallet: it
// looks the reference up on the chain. Only a look that finds nothing after the payment could no
// longer arrive lets the person pay again.

/** What the review screen knows about this channel payment. */
export type ChannelPayPhase =
  /** Nothing is on its way with this reference: paying is allowed. */
  | { readonly step: 'ready' }
  /** The wallet or the network is working on it; the button is off. */
  | { readonly step: 'busy' }
  /** A payment may be on its way. The button checks the chain and never opens the wallet. */
  | { readonly step: 'unknown'; readonly payer: string; readonly lastValidBlockHeight: bigint | null }
  /** Paid and confirmed. */
  | { readonly step: 'paid'; readonly signature: string }

/** What the pay button does in each phase. */
export function payButtonFor(phase: ChannelPayPhase): {
  readonly action: 'pay' | 'check' | 'none'
  readonly disabled: boolean
} {
  if (phase.step === 'ready') return { action: 'pay', disabled: false }
  if (phase.step === 'unknown') return { action: 'check', disabled: false }
  return { action: 'none', disabled: true }
}

/**
 * The wallet stopped with an error before returning a signature. A refusal, or a session that never
 * opened, sent nothing: paying again is safe. Anything else may have reached the network.
 */
export function walletSentNothing(error: unknown): boolean {
  const code = walletErrorCode(error)
  if (code === WALLET_NOT_SIGNED || code === WALLET_AUTHORIZATION_FAILED || code === 'ERROR_WALLET_NOT_FOUND') {
    return true
  }
  return walletNeverConnected(error)
}

export type EarlierPaymentVerdict =
  | { readonly kind: 'paid'; readonly signature: string }
  /** The chain shows no payment, and one signed earlier can no longer arrive: paying again is safe. */
  | { readonly kind: 'not-paid' }
  /** Still not known: the payment may yet land, or the network could not be reached. */
  | { readonly kind: 'unknown' }

/**
 * One look at the chain for a payment that carries the reference. The block height is read first:
 * when it is already past the payment's last valid height, nothing signed then can land after the
 * look. Without that height the answer stays unknown unless the payment is found.
 */
export async function checkEarlierChannelPayment(deps: {
  readonly blockHeight: () => Promise<bigint>
  readonly findByReference: () => Promise<string | null>
  readonly lastValidBlockHeight: bigint | null
}): Promise<EarlierPaymentVerdict> {
  try {
    const height = await deps.blockHeight()
    const found = await deps.findByReference()
    if (found) return { kind: 'paid', signature: found }
    if (deps.lastValidBlockHeight !== null && height > deps.lastValidBlockHeight + EXPIRY_MARGIN_BLOCKS) {
      return { kind: 'not-paid' }
    }
    return { kind: 'unknown' }
  } catch {
    return { kind: 'unknown' }
  }
}
