import * as SecureStore from 'expo-secure-store'

import type { MessagingToken } from '@/adapters/messaging/xmtp'
import { EDGE_URL } from '@/core/config'

const SUBJECT_KEY = 'messaging.token-subject'

/** A random id for this install: the token subject is never a name or an address. */
async function tokenSubject(): Promise<string> {
  const saved = await SecureStore.getItemAsync(SUBJECT_KEY)
  if (saved) return saved
  const subject = crypto.randomUUID()
  await SecureStore.setItemAsync(SUBJECT_KEY, subject)
  return subject
}

/**
 * A short-lived messaging token from Lunko Edge's development route, which works only
 * while Edge runs with it enabled. Production tokens will follow a device-key signature.
 */
export async function fetchMessagingToken(): Promise<MessagingToken> {
  const response = await fetch(`${EDGE_URL}/dev/xmtp-token`, {
    body: JSON.stringify({ subject: await tokenSubject() }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  })
  if (!response.ok) {
    throw new Error(`Lunko Edge did not issue a messaging token (HTTP ${response.status})`)
  }
  return (await response.json()) as MessagingToken
}
