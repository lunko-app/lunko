import { type ChainTransfer, paysRequest } from './chain-transfer'
import { PAY_DECIMALS } from './pay-assets'
import { type PayCluster, type PayRequest, toBaseUnits } from './pay-request'

/**
 * What an incoming receipt says after it is held against the request it answers, strongest first:
 * - `notForRequest`: the transfer does not carry the request's payment reference, or is on another network;
 * - `amountOff`: it pays someone else, another token or less than asked;
 * - `otherPayer`: the paying wallet is not the one bound to the chat's @name;
 * - `payerUnchecked`: the payer could not be checked (no @name in the chat, or the check did not answer);
 * - `noRequest`: the request is no longer in this chat, so nothing is held against it;
 * - `matches`: payer, amount and payment reference all match.
 */
export type ReceiptCheck = 'notForRequest' | 'amountOff' | 'otherPayer' | 'payerUnchecked' | 'noRequest' | 'matches'

export function checkReceipt({
  cluster,
  payerBound,
  request,
  transfer,
}: {
  cluster: PayCluster
  /** Whether the paying wallet is bound to the chat's @name: null when that could not be checked. */
  payerBound: boolean | null
  request: PayRequest | undefined
  transfer: ChainTransfer
}): ReceiptCheck {
  if (!request) return 'noRequest'
  if (request.cluster !== cluster || !transfer.accounts.includes(request.reference)) return 'notForRequest'
  const amount = toBaseUnits(request.amount, PAY_DECIMALS[request.currency])
  if (amount === null || !paysRequest(transfer, { amount, mint: request.mint, recipient: request.recipient })) {
    return 'amountOff'
  }
  // The payer signs for its own money: a transfer whose fee someone else paid is not the payer's own.
  if (payerBound === false || transfer.from !== transfer.feePayer) return 'otherPayer'
  if (payerBound === null) return 'payerUnchecked'
  return 'matches'
}
