// The recovery key's inbox steps (src/adapters/messaging/recovery-inbox.ts, the very code the phone runs)
// against a real messaging server: the local stack of compose.yaml and Lunko Edge for the tokens.
//   XMTP_BACKEND_URL (default http://127.0.0.1:5050), EDGE_URL (default http://127.0.0.1:8787)
// Every key is made here and lives in memory only; nothing is printed but the test names.

import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { after, describe, it } from 'node:test'

import {
  Client,
  generateInboxId,
  inboxIdForWithBackend,
  inboxStatesWithBackend,
  LocalSigningKey,
  type ClientOptions,
  type Credential,
  type CredentialSource,
  type PublicIdentity,
} from '@xmtp/node-sdk'

import {
  adoptRecovery,
  joinAccountInbox,
  KeyOpensNoInboxError,
  lookupInbox,
  makeAccountInbox,
  replaceRecovery,
  revokeOthers,
  sameIdentity,
  startLink,
  type InboxKeys,
  type TemporaryInstallations,
} from '../../../src/adapters/messaging/recovery-inbox.ts'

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

const backend = () => ({ credentials: credentials(), url: BACKEND_URL })

const options = (): ClientOptions => ({ backend: backend(), storage: { location: 'inMemory' } })

const opened: Client[] = []
after(async () => {
  await Promise.all(opened.map((client) => client.end().catch(() => undefined)))
})

/** Opens a client; here every phone keeps its database in memory, as the temporary client always does. */
async function open(signer: LocalSigningKey, _where: 'phone' | 'memory'): Promise<Client> {
  const client = await Client.create(signer, options())
  opened.push(client)
  return client
}

const newKey = () => LocalSigningKey.fromBytes(new Uint8Array(randomBytes(32)))

/** The network lookup the phone makes before any client of the key (xmtp.ts passes the same two calls). */
const findInbox = lookupInbox<LocalSigningKey>(
  (identity) => inboxIdForWithBackend(backend(), identity as PublicIdentity),
  (inboxIds) => inboxStatesWithBackend(backend(), inboxIds),
)

/** Whether any inbox exists for `inboxId` on the server (one nobody made has no identity update). */
async function inboxExists(inboxId: string): Promise<boolean> {
  try {
    return (await inboxStatesWithBackend(backend(), [inboxId])).length > 0
  } catch (error) {
    if (/missing identity update/i.test(`${String(error)} ${JSON.stringify(error)}`)) return false
    throw error
  }
}

async function keysOf(): Promise<InboxKeys<LocalSigningKey>> {
  const [phone, recovery] = await Promise.all([newKey(), newKey()])
  return { phone, recovery }
}

/** The phone's note of temporary installations still to revoke (the secure store on a phone), with every write. */
function temporaries(): TemporaryInstallations & { ids: string[]; written: string[][] } {
  const note = {
    ids: [] as string[],
    written: [] as string[][],
    async read() {
      return [...note.ids]
    },
    async write(ids: string[]) {
      note.ids = [...ids]
      note.written.push([...ids])
    },
  }
  return note
}

/** This phone is whole in the inbox: its identity is a member and its installation is there. */
async function holdsThePhone(client: Client, phoneKey: LocalSigningKey, label: string): Promise<void> {
  const [state, identity] = await Promise.all([client.inboxState(true), phoneKey.identity()])
  assert.ok(
    state.identities.some((known) => sameIdentity(known, identity)),
    `${label}: the phone's identity is in the inbox`,
  )
  assert.ok(
    state.installations.some((item) => item.id === client.installationId),
    `${label}: the phone's installation is in the inbox`,
  )
}

const installationsOf = async (client: Client) =>
  new Set((await client.inboxState(true)).installations.map((item) => item.id))

/** A device joining by QR: the account's phone adds its identity, the device signs the text. */
async function linkNewDevice(client: Client): Promise<void> {
  const device = await newKey()
  const link = await startLink(client, (await device.identity()).identifier)
  const signature = await device.sign({ text: link.text })
  assert.equal(signature.kind, 'ecdsa')
  await link.finish(signature.value)
  const state = await client.inboxState(true)
  const joined = await device.identity()
  assert.ok(
    state.identities.some((known) => sameIdentity(known, joined)),
    'the device joined the inbox',
  )
}

/** After a replacement the old key is no part of the inbox. */
async function oldKeyLeft(client: Client, oldKey: LocalSigningKey): Promise<void> {
  const state = await client.inboxState(true)
  const old = await oldKey.identity()
  assert.ok(!state.identities.some((known) => sameIdentity(known, old)), 'the old key left the inbox')
  assert.ok(!sameIdentity(state.recoveryIdentity, old), 'the old key is not the recovery identity')
}

/** The newest text of the direct chat between `client` and `peer`, after a sync. */
async function lastTextFrom(client: Client, peer: string): Promise<string | null> {
  await client.conversations.syncAll(['allowed', 'unknown'])
  const dms = await client.conversations.listDms({ consentStates: ['allowed', 'unknown'] })
  for (const dm of dms) {
    if ((await dm.peerInboxId()) !== peer) continue
    await dm.sync()
    const messages = await dm.messages({ direction: 'descending', limit: 10 })
    for (const message of messages) {
      if (message.senderInboxId === peer && message.content.kind === 'text') return message.content.value
    }
  }
  return null
}

async function waitForText(client: Client, peer: string, text: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if ((await lastTextFrom(client, peer)) === text) return
    await new Promise((resolve) => setTimeout(resolve, 500))
  }
  assert.fail(`«${text}» did not arrive`)
}

describe('the recovery key against a messaging server', () => {
  it('a new account: after «Replace the key» the phone keeps its identity and installation, and a device links', async () => {
    const keys = await keysOf()
    const phone = await makeAccountInbox(open, keys)
    await holdsThePhone(phone, keys.phone, 'before the replacement')

    await replaceRecovery(phone, keys.recovery, await newKey())

    await holdsThePhone(phone, keys.phone, 'after the replacement')
    await oldKeyLeft(phone, keys.recovery)
    await linkNewDevice(phone)
  })

  it('a new phone by the key: no temporary installation stays; after «Replace the key» the phone stays whole and a device links', async () => {
    const keys = await keysOf()
    const oldPhone = await makeAccountInbox(open, keys)

    const newKeys = { phone: await newKey(), recovery: keys.recovery }
    const note = temporaries()
    const phone = await joinAccountInbox(open, newKeys, oldPhone.inboxId, note, findInbox)
    assert.equal(phone.inboxId, oldPhone.inboxId, 'the new phone is in the same inbox')
    const afterReturn = await installationsOf(phone)
    await holdsThePhone(phone, newKeys.phone, 'after the return')

    await replaceRecovery(phone, keys.recovery, await newKey())

    await holdsThePhone(phone, newKeys.phone, 'after the replacement')
    await holdsThePhone(oldPhone, keys.phone, 'the old phone after the replacement')
    await oldKeyLeft(phone, keys.recovery)
    await linkNewDevice(phone)

    // Nothing temporary stayed after the return: the key's installation was written down, then revoked.
    const temporary = note.written[0]?.[0]
    assert.ok(temporary, 'the temporary installation was written down')
    assert.deepEqual(note.ids, [], 'nothing is left to revoke')
    assert.ok(!afterReturn.has(temporary), 'the temporary installation is revoked')
    assert.deepEqual(afterReturn, new Set([oldPhone.installationId, phone.installationId]), 'only the two phones')
  })

  it('after «Replace the key» the old key can do nothing in the inbox', async () => {
    const keys = await keysOf()
    const phone = await makeAccountInbox(open, keys)
    await replaceRecovery(phone, keys.recovery, await newKey())
    const before = await phone.inboxState(true)
    const [phoneIdentity, stranger] = await Promise.all([keys.phone.identity(), (await newKey()).identity()])

    // Signed by the old key, nothing goes through: no recovery change, no revocation, no identity leaves.
    await assert.rejects(phone.changeRecoveryIdentifier(keys.recovery, stranger), 'it changes no recovery identity')
    await assert.rejects(phone.revokeInstallations(keys.recovery, [phone.installationId]), 'it revokes nothing')
    await assert.rejects(phone.removeAccount(keys.recovery, phoneIdentity), 'it sends no identity away')
    // A thief with the old key and a phone of their own: the app's path back refuses, nothing joins the inbox.
    const thief = { phone: await newKey(), recovery: keys.recovery }
    await assert.rejects(
      joinAccountInbox(open, thief, phone.inboxId, temporaries(), findInbox),
      'it opens another inbox',
    )
    const elsewhere = await open(keys.recovery, 'memory')
    assert.notEqual(elsewhere.inboxId, phone.inboxId, 'a client of the old key is not in this inbox')

    const after = await phone.inboxState(true)
    assert.deepEqual(
      new Set(after.installations.map((item) => item.id)),
      new Set(before.installations.map((item) => item.id)),
    )
    assert.equal(after.identities.length, before.identities.length, 'no identity joined')
    const thiefIdentity = await thief.phone.identity()
    assert.ok(!after.identities.some((known) => sameIdentity(known, thiefIdentity)), "the thief's phone did not join")
  })

  it('a thief: after the return the key locks the stolen phone out; the returned phone sends and receives', async () => {
    const keys = await keysOf()
    const stolen = await makeAccountInbox(open, keys)
    const partner = await open(await newKey(), 'memory')

    const back = { phone: await newKey(), recovery: keys.recovery }
    const phone = await joinAccountInbox(open, back, stolen.inboxId, temporaries(), findInbox)
    await revokeOthers(phone, back)

    const state = await phone.inboxState(true)
    const stolenIdentity = await keys.phone.identity()
    assert.ok(!state.installations.some((item) => item.id === stolen.installationId), 'the stolen phone is revoked')
    assert.ok(
      !state.identities.some((known) => sameIdentity(known, stolenIdentity)),
      "the stolen phone's identity left",
    )
    await holdsThePhone(phone, back.phone, 'after the revocation')

    const dm = await phone.conversations.createDm(partner.inboxId)
    await dm.sendText('back again')
    await waitForText(partner, phone.inboxId, 'back again')
    const reply = await partner.conversations.createDm(phone.inboxId)
    await reply.sendText('welcome back')
    await waitForText(phone, partner.inboxId, 'welcome back')
  })

  it('a new phone by the key after a break: the next try revokes the temporary installation the break left', async () => {
    const keys = await keysOf()
    const oldPhone = await makeAccountInbox(open, keys)
    const newKeys = { phone: await newKey(), recovery: keys.recovery }
    const note = temporaries()
    // The phone's own client fails once: the temporary installation has added the phone and stays in the inbox.
    let breaks = 1
    const breaking = async (signer: LocalSigningKey, where: 'phone' | 'memory') => {
      if (where === 'phone' && breaks > 0) {
        breaks -= 1
        throw new Error('the network went away')
      }
      return open(signer, where)
    }
    await assert.rejects(joinAccountInbox(breaking, newKeys, oldPhone.inboxId, note, findInbox))
    assert.equal(note.ids.length, 1, 'the temporary installation is written down before the phone joins')
    const left = note.ids[0]!
    assert.ok((await installationsOf(oldPhone)).has(left), 'the break left it in the inbox')

    const phone = await joinAccountInbox(breaking, newKeys, oldPhone.inboxId, note, findInbox)
    assert.deepEqual(
      await installationsOf(phone),
      new Set([oldPhone.installationId, phone.installationId]),
      'both temporary installations are gone: no two of them stay',
    )
    assert.deepEqual(note.ids, [])
  })

  it('an account of 1.2.0 moved to a recovery key: after «Replace the key» the phone stays whole and a device links', async () => {
    const keys = await keysOf()
    // Before 1.3.0 the phone's identity made the inbox and was its recovery identity.
    const phone = await open(keys.phone, 'phone')
    await adoptRecovery(phone, keys)
    assert.ok(sameIdentity((await phone.inboxState(true)).recoveryIdentity, await keys.recovery.identity()))

    await replaceRecovery(phone, keys.recovery, await newKey())

    await holdsThePhone(phone, keys.phone, 'after the replacement')
    await oldKeyLeft(phone, keys.recovery)
    await linkNewDevice(phone)
  })

  it('a new phone by the key when Edge knows no inbox (back from a deletion): the key opens the inbox it guards', async () => {
    const keys = await keysOf()
    const oldPhone = await makeAccountInbox(open, keys)
    const phone = await joinAccountInbox(
      open,
      { phone: await newKey(), recovery: keys.recovery },
      null,
      temporaries(),
      findInbox,
    )
    assert.equal(phone.inboxId, oldPhone.inboxId, 'the same inbox, not a new one')
    assert.ok((await installationsOf(phone)).has(phone.installationId))
  })

  it('a key no inbox holds: the phone joins nothing and no inbox is made for the key', async () => {
    const lone = await newKey()
    const derived = generateInboxId(await lone.identity())
    await assert.rejects(
      joinAccountInbox(open, { phone: await newKey(), recovery: lone }, null, temporaries(), findInbox),
      KeyOpensNoInboxError,
    )
    assert.equal(await inboxExists(derived), false, 'no new inbox')
  })

  it('a key the account no longer holds (back from a deletion): the phone joins nothing, no inbox is made', async () => {
    const keys = await keysOf()
    const oldPhone = await makeAccountInbox(open, keys)
    // The key leaves the account's inbox: «Replace the key» gives its role to a new key and removes it.
    await replaceRecovery(oldPhone, keys.recovery, await newKey())
    const derived = generateInboxId(await keys.recovery.identity())
    const before = await installationsOf(oldPhone)
    await assert.rejects(
      joinAccountInbox(open, { phone: await newKey(), recovery: keys.recovery }, null, temporaries(), findInbox),
      KeyOpensNoInboxError,
    )
    assert.equal(await inboxExists(derived), false, 'no new inbox')
    assert.deepEqual(await installationsOf(oldPhone), before, 'the account gained no installation')
  })

  it('an inbox of the key alone (left by a step that broke off) is no account: its installations go, nothing joins', async () => {
    const lone = await newKey()
    const leftover = await open(lone, 'memory')
    const phoneKey = await newKey()
    await assert.rejects(
      joinAccountInbox(open, { phone: phoneKey, recovery: lone }, null, temporaries(), findInbox),
      KeyOpensNoInboxError,
    )
    const state = await leftover.inboxState(true)
    assert.equal(state.installations.length, 0, 'every installation of the key is revoked')
    const phoneIdentity = await phoneKey.identity()
    assert.ok(!state.identities.some((known) => sameIdentity(known, phoneIdentity)), 'the phone never joined')
  })

  it('a new phone by the key refuses an inbox the account does not bind', async () => {
    const keys = await keysOf()
    await makeAccountInbox(open, keys)
    await assert.rejects(
      joinAccountInbox(
        open,
        { phone: await newKey(), recovery: keys.recovery },
        'another-inbox',
        temporaries(),
        findInbox,
      ),
    )
  })
})
