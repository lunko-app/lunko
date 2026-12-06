import { createMMKV } from 'react-native-mmkv'

import type { PendingPayment, PendingPayments } from '@/features/pay/util/execute-payment'

// "Signature pending" records live on the phone only, one per request, until the payment is
// confirmed or can no longer arrive (A-06 rule 5).
const storage = createMMKV({ id: 'lunko-pay' })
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

/** Whether this phone has paid the address before: the first payment gets a caution (FINANCE check 4). */
export function hasPaidBefore(recipient: string): boolean {
  return storage.getBoolean(paidKey(recipient)) === true
}

export function rememberPaid(recipient: string): void {
  storage.set(paidKey(recipient), true)
}

const knownKey = 'known-recipients'

/** Addresses this phone has paid, for the look-alike check (FINANCE check 5). */
export function knownRecipients(): string[] {
  const raw = storage.getString(knownKey)
  try {
    return raw ? (JSON.parse(raw) as string[]) : []
  } catch {
    return []
  }
}

export function rememberRecipient(recipient: string): void {
  const known = knownRecipients()
  if (!known.includes(recipient)) storage.set(knownKey, JSON.stringify([...known, recipient].slice(-200)))
  rememberPaid(recipient)
}
