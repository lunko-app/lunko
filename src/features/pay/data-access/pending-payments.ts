import { openPhoneStore } from '@/adapters/storage/phone-store'

import type { PendingPayment, PendingPayments } from '@/features/pay/util/execute-payment'
import type { PayRequest } from '@/features/pay/util/pay-request'

// "Signature pending" records live on the phone only, one per request, until the payment is
// confirmed or can no longer arrive.
const storage = openPhoneStore('lunko-pay')
const key = (requestId: string) => `pending.${requestId}`

export const pendingPayments: PendingPayments = {
  clear(requestId) {
    storage.remove(key(requestId))
  },
  get(requestId) {
    const raw = storage.getString(key(requestId))
    if (!raw) return undefined
    try {
      return JSON.parse(raw) as PendingPayment
    } catch {
      return undefined
    }
  },
  set(pending) {
    storage.set(key(pending.requestId), JSON.stringify(pending))
  },
}

const paidKey = (recipient: string) => `paid-to.${recipient}`

/** Whether this phone has paid the address before: the first payment gets a caution. */
export function hasPaidBefore(recipient: string): boolean {
  return storage.getBoolean(paidKey(recipient)) === true
}

export function rememberPaid(recipient: string): void {
  storage.set(paidKey(recipient), true)
}

const knownKey = 'known-recipients'

/** Addresses this phone has paid, for the look-alike check. */
export function knownRecipients(): string[] {
  const raw = storage.getString(knownKey)
  try {
    return raw ? (JSON.parse(raw) as string[]) : []
  } catch {
    return []
  }
}

const pairKey = (handle: string) => `paid-handle.${handle.toLowerCase()}`

/** The address this phone last paid the @name at: the pair «@name → address» lives on the phone only. */
export function addressPaidFor(handle: string): string | null {
  return storage.getString(pairKey(handle)) ?? null
}

export function rememberRecipient(recipient: string, handle?: string): void {
  const known = knownRecipients()
  if (!known.includes(recipient)) storage.set(knownKey, JSON.stringify([...known, recipient].slice(-200)))
  rememberPaid(recipient)
  if (handle) storage.set(pairKey(handle), recipient)
}

const draftKey = (peerInboxId: string) => `send-draft.${peerInboxId}`

/** A transfer to a person; `signature` once the network confirmed it and before its receipt reached the chat. */
export interface SendDraft {
  request: PayRequest
  signature?: string
}

/**
 * The transfer this phone is sending to a person, kept from "Next" until its receipt is in the chat.
 * After a restart during the wallet visit the same fields come back, so the pending record finds
 * the payment on the chain instead of a second transfer going out; a confirmed
 * transfer whose receipt did not go out keeps its signature, so the receipt goes out later.
 */
export const sendDrafts = {
  clear(peerInboxId: string): void {
    storage.remove(draftKey(peerInboxId))
  },
  get(peerInboxId: string): SendDraft | undefined {
    const raw = storage.getString(draftKey(peerInboxId))
    if (!raw) return undefined
    try {
      return JSON.parse(raw) as SendDraft
    } catch {
      return undefined
    }
  },
  /** The transfer still waits for the wallet or the network. */
  waiting(peerInboxId: string): PayRequest | undefined {
    const draft = sendDrafts.get(peerInboxId)
    return draft && !draft.signature && pendingPayments.get(draft.request.requestId) ? draft.request : undefined
  },
  markSent(peerInboxId: string, signature: string): void {
    const draft = sendDrafts.get(peerInboxId)
    if (draft) storage.set(draftKey(peerInboxId), JSON.stringify({ ...draft, signature }))
  },
  set(peerInboxId: string, request: PayRequest): void {
    storage.set(draftKey(peerInboxId), JSON.stringify({ request }))
  },
}
