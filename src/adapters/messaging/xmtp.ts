// The only module that talks to the XMTP SDK. Screens use the session it returns, so the
// messaging protocol can change without touching them.
//
// Keys stay on the phone: the identity key (secp256k1) and the 32-byte database key live
// in the secure store, and the SDK keeps its database encrypted (SQLCipher) with that key.
// The server stores and delivers encrypted envelopes only.

import { Client, LocalSigningKey, type Credential, type Message } from '@xmtp/react-native-sdk'
import * as SecureStore from 'expo-secure-store'

const IDENTITY_KEY = 'messaging.identity-key'
const DATABASE_KEY = 'messaging.database-key'

export interface MessagingText {
  id: string
  text: string
  senderInboxId: string
  fromMe: boolean
  sentAt: Date
}

export interface MessagingToken {
  token: string
  /** ISO 8601 time at which the token stops working. */
  expiresAt: string
}

export interface MessagingOptions {
  serverUrl: string
  /** A short-lived access token for the messaging server, issued by Lunko Edge. */
  getToken(): Promise<MessagingToken>
  onText(message: MessagingText): void
  onError(error: unknown): void
}

export interface MessagingSession {
  readonly inboxId: string
  /** Opens (or reuses) the direct conversation with `peerInboxId` and sends `text`. */
  sendText(peerInboxId: string, text: string): Promise<void>
  /** The latest texts of the direct conversation with `peerInboxId`, oldest first. */
  history(peerInboxId: string, limit?: number): Promise<MessagingText[]>
  disconnect(): Promise<void>
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return bytes
}

async function loadOrCreateSigner(): Promise<LocalSigningKey> {
  const saved = await SecureStore.getItemAsync(IDENTITY_KEY)
  if (saved) return LocalSigningKey.fromHex(saved)
  const signer = await Client.generateKeys()
  await SecureStore.setItemAsync(IDENTITY_KEY, await signer.toHex())
  return signer
}

async function loadOrCreateDatabaseKey(): Promise<Uint8Array> {
  const saved = await SecureStore.getItemAsync(DATABASE_KEY)
  if (saved && saved.length === 64) return fromHex(saved)
  const key = crypto.getRandomValues(new Uint8Array(32))
  await SecureStore.setItemAsync(DATABASE_KEY, toHex(key))
  return key
}

function toText(message: Message, ownInboxId: string): MessagingText | undefined {
  if (message.content.kind !== 'text') return undefined
  return {
    id: message.id,
    text: message.content.value,
    senderInboxId: message.senderInboxId,
    fromMe: message.senderInboxId === ownInboxId,
    sentAt: new Date(Number(message.sentAt.ns / 1_000_000n)),
  }
}

export async function connectMessaging(options: MessagingOptions): Promise<MessagingSession> {
  const signer = await loadOrCreateSigner()
  const encryptionKey = await loadOrCreateDatabaseKey()
  if (encryptionKey.length !== 32) throw new Error('the messaging database key must be 32 bytes')

  const client = await Client.create(signer, {
    backend: {
      url: options.serverUrl,
      credentials: {
        async credential(): Promise<Credential> {
          const { token, expiresAt } = await options.getToken()
          return { value: `Bearer ${token}`, expiresAtSeconds: BigInt(Math.floor(Date.parse(expiresAt) / 1000)) }
        },
      },
    },
    storage: { location: 'default', encryptionKey },
  })
  const inboxId = client.inboxId

  const stream = client.conversations.streamAllMessages({ consentStates: ['allowed', 'unknown'] })
  const receiving = stream.onValue((message) => {
    const text = toText(message, inboxId)
    if (text) options.onText(text)
  })
  receiving.catch(options.onError)

  return {
    inboxId,
    async sendText(peerInboxId, text) {
      const dm = await client.conversations.createDm(peerInboxId)
      await dm.sendText(text)
    },
    async history(peerInboxId, limit = 20) {
      const dm = await client.conversations.getDmByInboxId(peerInboxId)
      if (!dm) return []
      const messages = await dm.messages({ limit, direction: 'descending' })
      return messages.flatMap((message) => toText(message, inboxId) ?? []).reverse()
    },
    async disconnect() {
      try {
        await stream.end()
        await receiving.catch(() => undefined)
      } finally {
        await client.end()
      }
    },
  }
}
