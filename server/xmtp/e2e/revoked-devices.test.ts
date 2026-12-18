// After a revoke the phone that revoked takes the device out of every accepted chat (src/adapters/messaging/
// revoked-devices.ts, the very code the phone runs), against a real messaging server: the local stack of compose.yaml
// and Lunko Edge for the tokens.
//   XMTP_BACKEND_URL (default http://127.0.0.1:5050), EDGE_URL (default http://127.0.0.1:8787)
// Every key is made here and lives in memory only; nothing is printed but the test names.

import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'

import { Client, type Credential, type CredentialSource, encodeText, LocalSigningKey } from '@xmtp/node-sdk'

import {
  type ChatWithKeptText,
  heldByDm,
  heldByGroup,
  newDeviceCheck,
  publishKept,
} from '../../../src/adapters/messaging/new-devices.ts'
import {
  membershipChanges,
  type RevokedCleanup,
  SWEEP_SURE_MS,
  sweepRevoked,
} from '../../../src/adapters/messaging/revoked-devices.ts'

const BACKEND_URL = process.env.XMTP_BACKEND_URL ?? 'http://127.0.0.1:5050'
const EDGE_URL = process.env.EDGE_URL ?? 'http://127.0.0.1:8787'

/** A fresh Edge token whenever the SDK asks for one. The subject is random, never a name. */
function credentials(): CredentialSource {
  const subject = randomUUID()
  return {
    async credential(): Promise<Credential> {
      const response = await fetch(`${EDGE_URL}/dev/xmtp-token`, {
        body: JSON.stringify({ subject }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      })
      if (!response.ok) throw new Error(`Lunko Edge did not issue a token: HTTP ${response.status}`)
      const { token, expiresAt } = (await response.json()) as { token: string; expiresAt: string }
      return { value: `Bearer ${token}`, expiresAtSeconds: BigInt(Math.floor(Date.parse(expiresAt) / 1000)) }
    },
  }
}

const opened: Client[] = []
after(async () => {
  await Promise.all(opened.map((client) => client.end().catch(() => undefined)))
})

async function open(signer: LocalSigningKey): Promise<Client> {
  const client = await Client.create(signer, {
    backend: { credentials: credentials(), url: BACKEND_URL },
    storage: { location: 'inMemory' },
  })
  opened.push(client)
  return client
}

const newKey = () => LocalSigningKey.fromBytes(new Uint8Array(randomBytes(32)))
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const CONSENT: ('allowed' | 'unknown')[] = ['allowed', 'unknown']

/** An account with two devices: `lost` opened the inbox, `kept` is the phone in the person's hand. */
async function twoDevices() {
  const [lostKey, keptKey, recovery] = await Promise.all([newKey(), newKey(), newKey()])
  const lost = await open(lostKey)
  await lost.unsafeAddAccount(recovery, false)
  await lost.changeRecoveryIdentifier(lostKey, await recovery.identity())
  await lost.unsafeAddAccount(keptKey, false)
  const kept = await open(keptKey)
  assert.equal(kept.inboxId, lost.inboxId)
  return { kept, lost, lostKey, recovery }
}

async function texts(client: Client, chatId: string): Promise<string[]> {
  await client.conversations.syncAll(CONSENT)
  const chat = await client.conversations.getById(chatId)
  if (!chat) return []
  await chat.sync().catch(() => undefined)
  return (await chat.messages()).flatMap((item) => (item.content.kind === 'text' ? [item.content.value] : []))
}

/** The passes of `client` over `list`, as xmtp.ts runs them; resolves once nothing is left to do. */
async function cleanUp(client: Client, list: { now: RevokedCleanup | null }, touched: string[] = []): Promise<void> {
  const pass = () =>
    sweepRevoked({
      chats: async () => [],
      memory: { read: () => list.now, write: (next) => void (list.now = next) },
      present: async () => new Set((await client.inboxState(true)).installations.map((item) => item.id)),
      async withChat(id, work) {
        const chat = await client.conversations.getById(id)
        if (!chat) return 'gone'
        await work({
          changes: async () => membershipChanges((await chat.debugInfo()).localCommitLog),
          devices: async () => ('peerInboxId' in chat ? null : (await heldByGroup(chat)).ids),
          silent: () => {
            touched.push(id)
            return chat.sendReadReceipt()
          },
          sync: () => chat.sync(),
        })
        return 'done'
      },
    })
  for (let wait = await pass(); wait !== null; wait = await pass()) await sleep(wait)
}

/** What 1.3.0 (10) and earlier do once they know a chat's devices: a kept text goes out as it is. */
async function sendAsBefore(chat: { prepareMessage: Function; publishMessage: Function }, text: string) {
  await chat.publishMessage(await chat.prepareMessage(encodeText(text)))
}

describe('a revoked device and the chats', () => {
  it('reads the first kept text of a person after a revoke when nobody cleans the chat up', async () => {
    const { kept, lost, lostKey, recovery } = await twoDevices()
    const friend = await open(await newKey())
    const dm = await friend.conversations.createDm(kept.inboxId)
    await dm.sendText('before')
    assert.ok((await texts(lost, dm.id)).includes('before'))
    await sleep(6_000)
    await kept.revokeInstallations(recovery, [lost.installationId])
    await kept.removeAccount(recovery, await lostKey.identity())
    await sleep(SWEEP_SURE_MS)
    await sendAsBefore(dm, 'after')
    // The control of the two tests below: without it they would prove nothing.
    assert.ok((await texts(lost, dm.id)).includes('after'))
  })

  it('reads nothing once the phone that revoked it cleaned up, in a chat and in a group', async () => {
    const { kept, lost, lostKey, recovery } = await twoDevices()
    const friend = await open(await newKey())
    const dm = await friend.conversations.createDm(kept.inboxId)
    const group = await friend.conversations.createGroup([kept.inboxId])
    await dm.sendText('before')
    await group.sendText('before')
    for (const id of [dm.id, group.id]) {
      assert.ok((await texts(lost, id)).includes('before'))
      assert.ok((await texts(kept, id)).includes('before'))
    }
    await sleep(6_000)
    await kept.revokeInstallations(recovery, [lost.installationId])
    await kept.removeAccount(recovery, await lostKey.identity())
    const list = { now: { at: Date.now(), chats: [dm.id, group.id], devices: [lost.installationId] } }
    await cleanUp(kept, list)
    assert.equal(list.now, null)
    await sendAsBefore(dm, 'after')
    await sendAsBefore(group, 'after')
    for (const id of [dm.id, group.id]) {
      assert.ok((await texts(kept, id)).includes('after'), 'the phone in hand reads on')
      assert.ok(!(await texts(lost, id)).includes('after'), 'the revoked device does not')
    }
    // The friend sees no message of it: the library lists no read receipts among a chat's messages.
    const seen = (await dm.sync().then(() => dm.messages())).map((item) => item.content.kind)
    assert.ok(!seen.includes('readReceipt'))
  })

  it('leaves a chat the device never was in once the window has passed, with one silent message a pass', async () => {
    const { kept, lost, lostKey, recovery } = await twoDevices()
    await sleep(6_000)
    await kept.revokeInstallations(recovery, [lost.installationId])
    await kept.removeAccount(recovery, await lostKey.identity())
    await sleep(6_000)
    const friend = await open(await newKey())
    const dm = await kept.conversations.createDm(friend.inboxId)
    await dm.sendText('hello')
    const touched: string[] = []
    const list = { now: { at: Date.now() - 6_000, chats: [dm.id], devices: [lost.installationId] } }
    await cleanUp(kept, list, touched)
    assert.equal(list.now, null)
    assert.equal(touched.length, 2)
  })

  it('reads no kept text of a person whose app looks for revoked devices, with no clean-up', async () => {
    const { kept, lost, lostKey, recovery } = await twoDevices()
    const friend = await open(await newKey())
    const dm = await friend.conversations.createDm(kept.inboxId)
    const known = new Set<string>()
    const memory = {
      add: (_: string, ids: readonly string[]) => ids.forEach((id) => known.add(id)),
      read: () => known,
      remove: (_: string, ids: readonly string[]) => ids.forEach((id) => known.delete(id)),
    }
    const check = newDeviceCheck(async (ids) => friend.inboxStates([...ids], true), friend.installationId, 10_000)
    const chat: ChatWithKeptText = {
      cancel: async (id) => (await dm.deleteMessage(id), true),
      forget: (ids) => memory.remove(dm.id, ids),
      heldDevices: () => heldByDm(dm, memory),
      id: dm.id,
      introduce: () => dm.sendReadReceipt(),
      keep: (text) => dm.prepareMessage(encodeText(text)),
      memberInboxIds: async () => [friend.inboxId, kept.inboxId],
      publish: (id) => dm.publishMessage(id),
      remember: (ids) => memory.add(dm.id, ids),
    }
    const send = async (text: string) => publishKept(chat, check, await chat.keep(text), text)
    await send('before')
    assert.ok((await texts(lost, dm.id)).includes('before'))
    await sleep(6_000)
    await kept.revokeInstallations(recovery, [lost.installationId])
    await kept.removeAccount(recovery, await lostKey.identity())
    await sleep(SWEEP_SURE_MS)
    await send('after')
    assert.ok((await texts(kept, dm.id)).includes('after'))
    assert.ok(!(await texts(lost, dm.id)).includes('after'))
  })
})
