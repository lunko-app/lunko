// The hidden group of the account's own devices (src/adapters/messaging/devices-group.ts, the very code the phone
// runs) against a real messaging server: the local stack of compose.yaml and Lunko Edge for the tokens.
//   XMTP_BACKEND_URL (default http://127.0.0.1:5050), EDGE_URL (default http://127.0.0.1:8787)
// Every key is made here and lives in memory only; nothing is printed but the test names.

import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'

import {
  Client,
  type Credential,
  type CredentialSource,
  type Group,
  LocalSigningKey,
  Timestamp,
  verifySignedWithPublicKey,
} from '@xmtp/node-sdk'

import {
  announceDevice,
  DEVICES_GROUP,
  type DeviceNote,
  type DevicesTools,
  notesOfGroups,
  ownDevicesGroups,
} from '../../../src/adapters/messaging/devices-group.ts'

const BACKEND_URL = process.env.XMTP_BACKEND_URL ?? 'http://127.0.0.1:5050'
const EDGE_URL = process.env.EDGE_URL ?? 'http://127.0.0.1:8787'
const CONSENT = ['allowed', 'unknown'] as const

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

function fromHex(hex: string): Uint8Array {
  return Uint8Array.from(hex.match(/../g) ?? [], (byte) => parseInt(byte, 16))
}

/** The library's calls for one client, as xmtp.ts passes them on the phone. */
function toolsOf(client: Client): DevicesTools<Group> {
  return {
    inboxId: client.inboxId,
    installationId: client.installationId,
    async listGroups(strict) {
      const syncing = client.conversations.syncAll([...CONSENT])
      await (strict ? syncing : syncing.catch(() => undefined))
      return client.conversations.listGroups({ consentStates: [...CONSENT] })
    },
    createGroup: () => client.conversations.createGroup([], { appData: DEVICES_GROUP, description: '', name: '' }),
    readPage: (group, afterNs, limit) =>
      group.messages({
        direction: 'ascending',
        limit,
        ...(afterNs === null ? {} : { sentAfter: new Timestamp(afterNs) }),
      }),
    sign: (text) => client.signWithInstallationKey(text),
    verify: (text, signature, installation) => verifySignedWithPublicKey(text, signature, fromHex(installation)),
  }
}

type Device = {
  client: Client
  signer: LocalSigningKey
  tools: DevicesTools<Group>
  address: string
  subject: string
  name: string
}

async function deviceOf(client: Client, signer: LocalSigningKey, name: string): Promise<Device> {
  const address = (await signer.identity()).identifier.toLowerCase()
  const subject = `k1_${randomBytes(24).toString('base64url')}`
  return { address, client, name, signer, subject, tools: toolsOf(client) }
}

/** A new account: its first phone. */
async function firstPhone(name = 'Phone A'): Promise<Device> {
  const signer = await newKey()
  return deviceOf(await open(signer), signer, name)
}

/** Another device of the same account: the first phone adds its identity, as a QR link does. */
async function joining(account: Device, name: string): Promise<Device> {
  const signer = await newKey()
  await account.client.unsafeAddAccount(signer, false)
  return deviceOf(await open(signer), signer, name)
}

/** The device writes its note, as the app does after it opens or reads another device's note. */
async function announce(device: Device): Promise<void> {
  const state = await device.client.inboxState(true)
  const present = new Set(state.installations.map((item) => item.id))
  await announceDevice(device.tools, { address: device.address, name: device.name, subject: device.subject }, present)
}

/** The list «Menu → Devices» reads on `device`. */
async function listOn(device: Device): Promise<DeviceNote[]> {
  return notesOfGroups(device.tools, await ownDevicesGroups(device.tools, false), false)
}

/** Whether `reader` sees `other`'s note, and `other` has read `reader`'s. */
async function confirms(reader: Device, other: Device): Promise<boolean> {
  const note = (await listOn(reader)).find((item) => item.installation === other.client.installationId)
  return note !== undefined && note.seen.includes(reader.client.installationId)
}

/** Every device writes its note in turn until each sees every other confirmed; false after `rounds`. */
async function exchange(devices: Device[], rounds = 4): Promise<boolean> {
  for (let round = 0; round < rounds; round += 1) {
    for (const device of devices) await announce(device)
    let all = true
    for (const reader of devices) {
      for (const other of devices) if (other !== reader && !(await confirms(reader, other))) all = false
    }
    if (all) return true
  }
  return false
}

/** A stranger's group with the devices mark that has `account` in it; with `leave` the stranger hands it over. */
async function strangersGroup(account: Device, leave: boolean): Promise<string> {
  const stranger = await open(await newKey())
  const group = await stranger.conversations.createGroup([account.client.inboxId], {
    appData: DEVICES_GROUP,
    description: '',
    name: '',
  })
  if (leave) {
    await group.addSuperAdmin(account.client.inboxId)
    await group.removeSuperAdmin(stranger.inboxId)
    await group.requestRemoval()
  }
  for (let tries = 0; tries < 15; tries += 1) {
    await account.client.conversations.syncAll([...CONSENT])
    const onAccount = (await account.client.conversations.listGroups({ consentStates: [...CONSENT] })).find(
      (item) => item.id === group.id,
    )
    if (onAccount) {
      await onAccount.sync().catch(() => undefined)
      const members = (await onAccount.members()).map((member) => member.inboxId)
      const ready = leave ? members.every((id) => id === account.client.inboxId) : members.includes(stranger.inboxId)
      if (ready) {
        assert.equal(onAccount.creatorInboxId, stranger.inboxId, 'the stranger made it')
        return group.id
      }
    }
    await sleep(1000)
  }
  throw new Error('the stranger’s group did not reach the account')
}

/** The texts this account's inbox sent in group `id`, as `device` reads them. */
async function ownTextsIn(device: Device, id: string): Promise<string[]> {
  const group = (await device.client.conversations.listGroups({ consentStates: [...CONSENT] })).find(
    (item) => item.id === id,
  )
  if (!group) return []
  await group.sync().catch(() => undefined)
  return (await group.messages({ direction: 'ascending' }))
    .filter((message) => message.senderInboxId === device.client.inboxId && message.content.kind === 'text')
    .map((message) => String((message.content as { value?: unknown }).value))
}

describe('the group of the account’s own devices against a messaging server', () => {
  it('(a) two devices that each made a group read each other’s notes and confirm each other', async () => {
    const a = await firstPhone()
    await announce(a)
    // B joins after A made its group: A's group has no installation of B yet, so B makes a group of its own.
    const b = await joining(a, 'Phone B')
    await announce(b)
    const groupsOfB = await ownDevicesGroups(b.tools, true)
    const groupsOfA = await ownDevicesGroups(a.tools, true)
    assert.equal(groupsOfA.length, 2, 'two groups of the same account')
    assert.ok(groupsOfB.length >= 1)
    assert.ok(await exchange([a, b]), 'each device sees the other confirmed')
    // Both write to the same group in the end: the smallest id.
    const smallest = [...groupsOfA.map((group) => group.id)].sort()[0]
    assert.equal((await ownDevicesGroups(a.tools, false))[0]?.id, smallest)
    assert.equal((await ownDevicesGroups(b.tools, false))[0]?.id, smallest)
  })

  it('(b) a group with a stranger in it is never read and never written to: the stranger’s, or the account’s own', async () => {
    const a = await firstPhone()
    const b = await joining(a, 'Phone B')
    assert.ok(await exchange([a, b]), 'A and B see each other confirmed')
    const strangers = await strangersGroup(a, false)
    // A third device makes every note change, so A writes again.
    assert.ok(await exchange([a, b, await joining(a, 'Phone C')]), 'A, B and C see each other confirmed')
    assert.ok(!(await ownDevicesGroups(a.tools, true)).some((group) => group.id === strangers), 'not an own group')
    assert.deepEqual(await ownTextsIn(a, strangers), [], 'no note goes to the stranger')

    // One of the account's devices puts a stranger into an own group: from then on it is no own group either.
    const own = await ownDevicesGroups(b.tools, true)
    assert.ok(own.length > 0)
    const outsider = await open(await newKey())
    for (const group of own) await group.addMembers([outsider.inboxId])
    const before = await Promise.all(own.map((group) => ownTextsIn(a, group.id)))
    assert.ok(await exchange([a, b, await joining(a, 'Phone D')]), 'A, B and D see each other confirmed')
    const now = await ownDevicesGroups(a.tools, true)
    for (const [index, group] of own.entries()) {
      assert.ok(!now.some((item) => item.id === group.id), 'a group with a stranger in it is no own group')
      assert.deepEqual(await ownTextsIn(a, group.id), before[index], 'nothing more is written where the stranger reads')
    }
  })

  it('(c) a group a stranger made, handed to the account and left, is never read and never written to', async () => {
    const a = await firstPhone()
    const b = await joining(a, 'Phone B')
    assert.ok(await exchange([a, b]), 'A and B see each other confirmed')
    const strangers = await strangersGroup(a, true)
    // A later device is added to the stranger's group by A itself, not by the stranger: it must not count it either.
    const c = await joining(a, 'Phone C')
    assert.ok(await exchange([a, b, c]), 'A, B and C see each other confirmed')
    for (const device of [a, b, c]) {
      const own = await ownDevicesGroups(device.tools, true)
      assert.ok(!own.some((group) => group.id === strangers), `not an own group on ${device.name}`)
      assert.deepEqual(
        await ownTextsIn(device, strangers),
        [],
        `no note goes to the stranger’s group from ${device.name}`,
      )
    }
  })

  it('(d) a third device after the second one was revoked: the two confirm each other, the revoked one stays out', async () => {
    const a = await firstPhone()
    const b = await joining(a, 'Phone B')
    assert.ok(await exchange([a, b]), 'A and B see each other confirmed')
    await a.client.revokeInstallations(a.signer, [b.client.installationId])
    const c = await joining(a, 'Phone C')
    assert.ok(await exchange([a, c]), 'A and C see each other confirmed')
    const onA = await listOn(a)
    const noteOfA = onA.find((note) => note.installation === a.client.installationId)
    assert.ok(noteOfA)
    assert.ok(!noteOfA.seen.includes(b.client.installationId), 'the revoked device is not confirmed')
    assert.ok(noteOfA.seen.includes(c.client.installationId))
  })

  it('a note one device writes for another installation binds nothing: only that installation’s own note does', async () => {
    const a = await firstPhone()
    const b = await joining(a, 'Phone B')
    assert.ok(await exchange([a, b]), 'A and B see each other confirmed')
    const c = await joining(a, 'Phone C')
    // B writes a note for C before C does: C's installation, another address and name, signed by B.
    const [target] = await ownDevicesGroups(b.tools, true)
    assert.ok(target)
    const forged = {
      address: `0x${'1'.repeat(40)}`,
      installation: c.client.installationId,
      kind: 'lunko-device',
      name: 'Forged',
      seen: [],
      subject: `k1_${'A'.repeat(32)}`,
      v: 2,
    }
    const signature = await b.client.signWithInstallationKey(JSON.stringify(forged))
    await target.sendText(JSON.stringify({ ...forged, sig: Buffer.from(signature).toString('hex') }))
    // The binding first: a forged note that bound C would also make A confirm C before C could read A's note.
    const settled = await exchange([a, b, c])
    for (const reader of [a, b]) {
      const noteOfC = (await listOn(reader)).find((note) => note.installation === c.client.installationId)
      assert.equal(noteOfC?.name, 'Phone C', 'the name is C’s own')
      assert.equal(noteOfC?.address, c.address, 'the address is C’s own')
      assert.equal(noteOfC?.subject, c.subject)
    }
    assert.ok(settled, 'A, B and C see each other confirmed')
  })
})
