// Development test bot for the app's messaging screen. It keeps one inbox on the local
// messaging server and answers every text with "echo: <text>", so a single phone can
// check delivery both ways. Its keys and encrypted database live in .local/ (never
// committed). It logs sizes and times, never message text.
//
// Usage: npm run bot (after npm run setup, docker compose up and Lunko Edge with
// npm run dev:messaging). Put the inbox id it prints into the app's LUNKO_XMTP_TEST_BOT.

import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'

import { Client, LocalSigningKey, type Credential } from '@xmtp/node-sdk'

const BACKEND_URL = process.env.XMTP_BACKEND_URL ?? 'http://127.0.0.1:5050'
const EDGE_URL = process.env.EDGE_URL ?? 'http://127.0.0.1:8787'
const ECHO_PREFIX = 'echo: '

const localDir = join(import.meta.dirname, '.local')
const envPath = join(localDir, 'bot.env')
mkdirSync(join(localDir, 'bot-db'), { recursive: true })

// Keys: created once, then reused so that the inbox id stays the same.
const saved = existsSync(envPath) ? parseEnv(readFileSync(envPath, 'utf8')) : {}
const signer = saved.BOT_IDENTITY_KEY
  ? await LocalSigningKey.fromHex(saved.BOT_IDENTITY_KEY)
  : await Client.generateKeys()
const databaseKey = saved.BOT_DATABASE_KEY ?? randomBytes(32).toString('hex')
const subject = saved.BOT_TOKEN_SUBJECT ?? randomUUID()
writeFileSync(
  envPath,
  [
    '# Development test bot keys, written by server/xmtp/bot.ts. Never commit them.',
    `BOT_IDENTITY_KEY=${await signer.toHex()}`,
    `BOT_DATABASE_KEY=${databaseKey}`,
    `BOT_TOKEN_SUBJECT=${subject}`,
    '',
  ].join('\n'),
  { mode: 0o600 },
)

async function credential(): Promise<Credential> {
  const response = await fetch(`${EDGE_URL}/dev/xmtp-token`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ subject }),
  })
  if (!response.ok) throw new Error(`Lunko Edge did not issue a token: HTTP ${response.status}`)
  const { token, expiresAt } = (await response.json()) as { token: string; expiresAt: string }
  return { value: `Bearer ${token}`, expiresAtSeconds: BigInt(Math.floor(Date.parse(expiresAt) / 1000)) }
}

const client = await Client.create(signer, {
  backend: { url: BACKEND_URL, credentials: { credential } },
  storage: { location: { directory: join(localDir, 'bot-db') }, encryptionKey: Buffer.from(databaseKey, 'hex') },
})
writeFileSync(join(localDir, 'bot-inbox.txt'), `${client.inboxId}\n`)
console.log(`Test bot inbox: ${client.inboxId}`)
console.log(`Server ${BACKEND_URL} · Edge ${EDGE_URL} · answering every text with an echo. Ctrl+C stops.`)

const abort = new AbortController()
process.on('SIGINT', () => abort.abort())
process.on('SIGTERM', () => abort.abort())

const stream = client.conversations.streamAllMessages({ signal: abort.signal, consentStates: ['allowed', 'unknown'] })
try {
  for await (const message of stream) {
    if (message.senderInboxId === client.inboxId || message.content.kind !== 'text') continue
    const conversation = await client.conversations.getById(message.conversationId)
    if (!conversation) continue
    const receivedAt = Date.now()
    const sentAt = Number(message.sentAt.ns / 1_000_000n)
    await conversation.sendText(`${ECHO_PREFIX}${message.content.value}`)
    console.log(
      `${new Date(receivedAt).toISOString()} · from ${message.senderInboxId.slice(0, 8)}… · ${message.content.value.length} chars · ` +
        `reached the bot ${receivedAt - sentAt} ms after sending · echo published in ${Date.now() - receivedAt} ms`,
    )
  }
} catch (error) {
  if (!abort.signal.aborted) throw error
} finally {
  await client.end()
}
