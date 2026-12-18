// A text the app keeps first and sends after, to a person whose phone came back with the recovery key after the
// account was deleted on the old one (src/adapters/messaging/new-devices.ts, the very code the phone runs), against
// a real messaging server: the local stack of compose.yaml and Lunko Edge for the tokens.
//   XMTP_BACKEND_URL (default http://127.0.0.1:5050), EDGE_URL (default http://127.0.0.1:8787)
// Every key is made here and lives in memory only; nothing is printed but the test names.

import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'

import {
  Client,
  type Credential,
  type CredentialSource,
  type Dm,
  encodeText,
  type Group,
  LocalSigningKey,
  Timestamp,
} from '@xmtp/node-sdk'

import {
  cancelKept,
  type ChatDevicesMemory,
  type ChatOfHeldText,
  type ChatWithKeptText,
  heldByDm,
  heldByGroup,
  type HeldTexts,
  keepHeldAgain,
  type NewDeviceCheck,
  newDeviceCheck,
  publishKept,
} from '../../../src/adapters/messaging/new-devices.ts'

const BACKEND_URL = process.env.XMTP_BACKEND_URL ?? 'http://127.0.0.1:5050'
const EDGE_URL = process.env.EDGE_URL ?? 'http://127.0.0.1:8787'
const CONSENT = ['allowed', 'unknown'] as const
/** The server takes a moment to show a new device to everyone; a person writes later than that. */
const SETTLE_MS = 5_000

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

/** The hidden hello of a search with Marta's @name, as new-device-hello.ts makes it on the phone. */
const HELLO = 'lunko://hello?h=marta_k&c=0000000000000000'

/** The check of the phone of `client`, as xmtp.ts makes it. */
function checkOf(client: Client): NewDeviceCheck {
  return newDeviceCheck(async (inboxIds) => client.inboxStates([...inboxIds], true), client.installationId)
}

/** Whether the server has a text of this phone. */
async function isSent(client: Client, id: string): Promise<boolean> {
  return (await client.conversations.getMessageById(id))?.deliveryStatus === 'published'
}

/** What the phone keeps for the check, in memory here: the devices of each chat, and the held texts. */
function phoneMemory(peerInboxId: string): { devices: ChatDevicesMemory; held: HeldTexts; peerInboxId: string } {
  const devices = new Map<string, Set<string>>()
  let held: ReturnType<HeldTexts['list']> = []
  return {
    peerInboxId,
    devices: {
      add: (chatId, ids) => void devices.set(chatId, new Set([...(devices.get(chatId) ?? []), ...ids])),
      read: (chatId) => devices.get(chatId) ?? null,
      remove: (chatId, ids) => ids.forEach((id) => devices.get(chatId)?.delete(id)),
    },
    held: {
      drop: (id) => void (held = held.filter((text) => text.id !== id)),
      list: () => held,
      put: (text) => void (held = [...held, text]),
    },
  }
}

/** The one-to-one chat as `publishText` of xmtp.ts sees it: the hello, or a read receipt where there is no @name. */
function dmWithKeptText(
  client: Client,
  dm: Dm,
  hello: string | null,
  memory?: ReturnType<typeof phoneMemory>,
): ChatWithKeptText {
  return {
    cancel: (id) => cancelKept(dm, id, () => isSent(client, id)),
    heldDevices: () => heldByDm(dm, memory?.devices),
    hold: (id, text) => memory?.held.put({ atMs: Date.now(), id, peerInboxId: memory.peerInboxId, text }),
    id: dm.id,
    introduce: () => (hello === null ? dm.sendReadReceipt() : dm.sendText(hello)),
    keep: (text) => dm.prepareMessage(encodeText(text)),
    memberInboxIds: async () => [client.inboxId, ...[await dm.peerInboxId()].filter((id) => id !== null)],
    publish: (id) => dm.publishMessage(id),
    release: (id) => memory?.held.drop(id),
    remember: (devices) => memory?.devices.add(dm.id, devices),
  }
}

/** A chat after a start, as `unsentTexts` of xmtp.ts reads it for a held text. */
function chatAfterStart(client: Client, dm: Dm): ChatOfHeldText {
  return {
    has: async (id) => (await client.conversations.getMessageById(id)) != null,
    keep: (text) => dm.prepareMessage(encodeText(text)),
    keptSince: async (text, atMs) => {
      const since = BigInt(atMs) * 1_000_000n
      const [sent, unsent] = await Promise.all([
        dm.messages({ direction: 'ascending', limit: 50, sentAfter: new Timestamp(since - 1n) }),
        dm.messageRecoveryPage({ limit: 50 }, undefined, undefined),
      ])
      return [...sent, ...unsent.messages].some(
        (message) =>
          message.senderInboxId === client.inboxId &&
          message.sentAt.ns >= since &&
          message.content.kind === 'text' &&
          message.content.value === text,
      )
    },
  }
}

/** After a start: the held texts kept again, then every unsent text of the chat goes out, as the outbox sends them. */
async function startAgain(client: Client, dm: Dm, memory: ReturnType<typeof phoneMemory>): Promise<void> {
  await keepHeldAgain(memory.held, new Set(), async () => chatAfterStart(client, dm))
  const unsent = await dm.messageRecoveryPage({ limit: 50 }, undefined, undefined)
  for (const message of unsent.messages) await dm.publishMessage(message.id)
}

/** A group with a kept text: the same steps, with the devices the group names. */
function groupWithKeptText(client: Client, group: Group): ChatWithKeptText {
  return {
    cancel: (id) => cancelKept(group, id, () => isSent(client, id)),
    heldDevices: () => heldByGroup(group),
    id: group.id,
    introduce: () => group.sendReadReceipt(),
    keep: (text) => group.prepareMessage(encodeText(text)),
    memberInboxIds: async () => (await group.members()).map((member) => member.inboxId),
    publish: (id) => group.publishMessage(id),
  }
}

/** `prepareText` then `publishText`: the text is kept at once, and the check runs before it goes. */
async function keepThenSend(chat: ChatWithKeptText, check: NewDeviceCheck, text: string): Promise<boolean> {
  const kept = await chat.keep(text)
  return (await publishKept(chat, check, kept, text)) !== kept
}

/** The kept way without the check: what the phone did before. */
async function keepThenSendBlind(chat: ChatWithKeptText, text: string): Promise<void> {
  await chat.publish(await chat.keep(text))
}

/** The texts a phone reads in a chat, after a sync. */
async function textsIn(client: Client, chatId: string): Promise<string[]> {
  await client.conversations.syncAll([...CONSENT])
  const chat = await client.conversations.getById(chatId)
  if (!chat) return []
  await chat.sync()
  const messages = await chat.messages({ direction: 'ascending' })
  return messages.flatMap((message) => (message.content.kind === 'text' ? [message.content.value] : []))
}

/** Taras deletes the account on the phone and comes back on a new installation of the same inbox; the old is gone. */
async function comeBack(taras: Client): Promise<Client> {
  await taras.conversations.syncAll([...CONSENT])
  const back = await newKey()
  await taras.unsafeAddAccount(back, false)
  await taras.end()
  const phone = await open(back)
  await sleep(SETTLE_MS)
  return phone
}

/** Marta and Taras chat; Taras comes back after a deletion. Only Marta's side can bring the new phone in. */
async function dmBackAfterDeletion(hello: string | null = HELLO) {
  const taras = await open(await newKey())
  const marta = await open(await newKey())
  const dm = await marta.conversations.createDm(taras.inboxId)
  const chat = dmWithKeptText(marta, dm, hello)
  const check = checkOf(marta)
  await keepThenSend(chat, check, 'before')
  const phone = await comeBack(taras)
  return { chat, check, dm, marta, phone }
}

describe('a kept text and a phone back with the recovery key', () => {
  it('reaches the phone that came back from the first text on, after the hello with the @name', async () => {
    const { chat, check, dm, phone } = await dmBackAfterDeletion()

    assert.equal(await keepThenSend(chat, check, 'first after the return'), true)
    assert.equal(await keepThenSend(chat, check, 'second'), false)

    await sleep(2_000)
    assert.deepEqual(await textsIn(phone, dm.id), [HELLO, 'first after the return', 'second'])
  })

  it('reaches it from the first text on after a read receipt, where there is no @name to give', async () => {
    const { chat, check, dm, phone } = await dmBackAfterDeletion(null)

    assert.equal(await keepThenSend(chat, check, 'first after the return'), true)
    await sleep(2_000)
    assert.deepEqual(await textsIn(phone, dm.id), ['first after the return'])
  })

  it('without the check the first text never reaches it (the fault this guards against)', async () => {
    const { chat, dm, phone } = await dmBackAfterDeletion()

    await keepThenSendBlind(chat, 'first after the return')
    await sleep(2_000)
    assert.deepEqual(await textsIn(phone, dm.id), [])
  })

  it('in a group of three, the text reaches the member who came back, and the group says who is missing', async () => {
    const olia = await open(await newKey())
    const marta = await open(await newKey())
    const taras = await open(await newKey())
    const group = await olia.conversations.createGroup([marta.inboxId, taras.inboxId])
    const chat = groupWithKeptText(olia, group)
    const check = checkOf(olia)
    assert.equal(await keepThenSend(chat, check, 'before'), false)

    const phone = await comeBack(taras)
    assert.deepEqual(await check.find(chat), [phone.installationId])
    assert.equal(await keepThenSend(chat, check, 'first after the return'), true)
    assert.deepEqual(await check.find(chat), [])

    await sleep(2_000)
    assert.deepEqual(await textsIn(phone, group.id), ['first after the return'])
    assert.deepEqual(await textsIn(marta, group.id), ['before', 'first after the return'])
  })

  it('in a group, without the check the first text never reaches the member who came back', async () => {
    const olia = await open(await newKey())
    const marta = await open(await newKey())
    const taras = await open(await newKey())
    const group = await olia.conversations.createGroup([marta.inboxId, taras.inboxId])
    const chat = groupWithKeptText(olia, group)
    await keepThenSendBlind(chat, 'before')

    const phone = await comeBack(taras)
    await keepThenSendBlind(chat, 'first after the return')
    await sleep(2_000)
    assert.deepEqual(await textsIn(phone, group.id), [])
  })

  it('sends nothing more while the chat holds every device', async () => {
    const taras = await open(await newKey())
    const marta = await open(await newKey())
    const dm = await marta.conversations.createDm(taras.inboxId)
    const chat = dmWithKeptText(marta, dm, HELLO)
    const check = checkOf(marta)

    // A new chat's devices are all new by the clock: the first text brings them in once, then nothing more.
    const brought = [
      await keepThenSend(chat, check, 'one'),
      await keepThenSend(chat, check, 'two'),
      await keepThenSend(chat, check, 'three'),
    ]
    assert.deepEqual(brought.slice(1), [false, false])
    const shown = await textsIn(taras, dm.id)
    assert.deepEqual(
      shown.filter((text) => text !== HELLO),
      ['one', 'two', 'three'],
    )
    assert.ok(shown.filter((text) => text === HELLO).length <= 1)
  })

  it('never takes back a kept text the server already has', async () => {
    const taras = await open(await newKey())
    const marta = await open(await newKey())
    const dm = await marta.conversations.createDm(taras.inboxId)
    const chat = dmWithKeptText(marta, dm, HELLO)
    const id = await chat.keep('already out')
    await chat.publish(id)

    assert.equal(await chat.cancel(id), false)
    await dm.sendText('after')
    await sleep(2_000)
    assert.deepEqual(await textsIn(taras, dm.id), ['already out', 'after'])
  })

  it('a text held when the app stopped between the cancel and the keep goes out once, after the next start', async () => {
    const taras = await open(await newKey())
    const marta = await open(await newKey())
    const memory = phoneMemory(taras.inboxId)
    const dm = await marta.conversations.createDm(taras.inboxId)
    const chat = dmWithKeptText(marta, dm, HELLO, memory)
    await keepThenSend(chat, checkOf(marta), 'before')
    const phone = await comeBack(taras)

    // The rare way up to the hello, and the app stops there: the library has no copy of the text, the phone holds it.
    const id = await chat.keep('first after the return')
    chat.hold?.(id, 'first after the return')
    assert.equal(await chat.cancel(id), true)
    await chat.introduce()
    assert.equal(memory.held.list().length, 1)

    await startAgain(marta, dm, memory)
    await startAgain(marta, dm, memory)
    assert.deepEqual(memory.held.list(), [])
    await sleep(2_000)
    assert.deepEqual(
      (await textsIn(phone, dm.id)).filter((text) => text !== HELLO),
      ['first after the return'],
    )
  })

  it('a held text the library still has, or has kept again, is not kept twice after a start', async () => {
    const taras = await open(await newKey())
    const marta = await open(await newKey())
    const memory = phoneMemory(taras.inboxId)
    const dm = await marta.conversations.createDm(taras.inboxId)
    const chat = dmWithKeptText(marta, dm, HELLO, memory)

    // Stopped before the cancel: the library still has the text.
    const first = await chat.keep('one')
    chat.hold?.(first, 'one')
    // Stopped after the keep, before the phone let go of it.
    const second = await chat.keep('two')
    chat.hold?.(second, 'two')
    assert.equal(await chat.cancel(second), true)
    await chat.keep('two')

    await startAgain(marta, dm, memory)
    assert.deepEqual(memory.held.list(), [])
    await sleep(2_000)
    assert.deepEqual(await textsIn(taras, dm.id), ['one', 'two'])
  })

  it('a new run of the app sends no second hello: the phone remembers the device it brought in', async () => {
    const { dm, marta, phone } = await dmBackAfterDeletion()
    const chat = dmWithKeptText(marta, dm, HELLO, phoneMemory(phone.inboxId))

    assert.equal(await keepThenSend(chat, checkOf(marta), 'first after the return'), true)
    // The next run: a fresh check, the same memory on the phone.
    assert.equal(await keepThenSend(chat, checkOf(marta), 'next run'), false)
    await sleep(2_000)
    assert.deepEqual(await textsIn(phone, dm.id), [HELLO, 'first after the return', 'next run'])
  })

  it('cancels a kept text the server does not have: it never goes out', async () => {
    const taras = await open(await newKey())
    const marta = await open(await newKey())
    const dm = await marta.conversations.createDm(taras.inboxId)
    const chat = dmWithKeptText(marta, dm, HELLO)
    const id = await chat.keep('cancelled')

    assert.equal(await chat.cancel(id), true)
    await dm.sendText('after')
    await sleep(2_000)
    assert.deepEqual(await textsIn(taras, dm.id), ['after'])
  })
})
