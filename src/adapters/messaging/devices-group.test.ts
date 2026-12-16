// The rules of the account's own group of devices, on fake groups. The same code against a real messaging server
// runs in server/xmtp/e2e/devices-group.test.ts (`npm run e2e`); this keeps the rules in CI.

import { createHash } from 'node:crypto'

import { describe, expect, it } from '@jest/globals'

import {
  announceDevice,
  DEVICES_GROUP,
  type DevicesGroupLike,
  type DevicesTools,
  isOwnDevicesGroup,
  type NoteMessage,
  notesOfGroups,
  ownDevicesGroups,
  parseNote,
} from './devices-group'

const INBOX = 'inbox-own'
const installation = (name: string) => createHash('sha256').update(name).digest('hex')
const X = installation('x')
const Y = installation('y')
const Z = installation('z')
const subject = (letter: string) => `k1_${letter.repeat(32)}`
const address = (digit: string) => `0x${digit.repeat(40)}`

/** A fake installation signature: whoever signs, the digest of its installation and the text. */
const signatureOf = (by: string, text: string) => new Uint8Array(createHash('sha256').update(`${by}\n${text}`).digest())

type FakeGroup = DevicesGroupLike & { messages: NoteMessage[] }

let clock = 1_000n
function group(id: string, options: { creator?: string; members?: string[]; appData?: string } = {}): FakeGroup {
  const messages: NoteMessage[] = []
  return {
    appData: options.appData ?? DEVICES_GROUP,
    creatorInboxId: options.creator ?? INBOX,
    id,
    members: async () => (options.members ?? [INBOX]).map((inboxId) => ({ inboxId })),
    messages,
    sendText: async (text: string) => {
      clock += 1_000_000n
      messages.push({
        content: { kind: 'text', value: text },
        id: `${id}-${messages.length}`,
        senderInboxId: INBOX,
        sentAt: { ns: clock },
      })
    },
    state: async () => ({ appData: options.appData ?? DEVICES_GROUP }),
    sync: async () => undefined,
  } as FakeGroup
}

/** A device of the account on `groups`; `calls` records the syncs and the groups it made. */
function device(id: string, groups: FakeGroup[]) {
  const calls: string[] = []
  const tools: DevicesTools<FakeGroup> = {
    createGroup: async () => {
      calls.push('create')
      const made = group(`made-${groups.length}`)
      groups.push(made)
      return made
    },
    inboxId: INBOX,
    installationId: id,
    listGroups: async (strict) => {
      calls.push(strict ? 'sync strict' : 'sync')
      return [...groups]
    },
    readPage: async (target, afterNs, limit) =>
      target.messages.filter((message) => afterNs === null || message.sentAt.ns > afterNs).slice(0, limit),
    sign: async (text) => signatureOf(id, text),
    verify: async (text, signature, by) => Buffer.from(signatureOf(by, text)).equals(Buffer.from(signature)),
  }
  return { calls, tools }
}

/** A note as `by` would sign it, about `about` (another installation when forged). */
function note(by: string, about: string, fields: { name: string; seen?: string[]; letter?: string; digit?: string }) {
  const body = {
    address: address(fields.digit ?? '1'),
    installation: about,
    kind: 'lunko-device',
    name: fields.name,
    seen: fields.seen ?? [],
    subject: subject(fields.letter ?? 'A'),
    v: 2,
  }
  const text = JSON.stringify(body)
  return JSON.stringify({ ...body, sig: Buffer.from(signatureOf(by, text)).toString('hex') })
}

describe('the group of the account’s own devices', () => {
  it('counts a group only when this inbox made it, it carries the mark and every member is this inbox', async () => {
    const good = group('good')
    const handedOver = group('handed', { creator: 'stranger' })
    const withStranger = group('with-stranger', { members: [INBOX, 'stranger'] })
    const unmarked = group('unmarked', { appData: '' })
    const empty = group('empty', { members: [] })
    expect(await isOwnDevicesGroup(good, INBOX)).toBe(true)
    for (const other of [handedOver, withStranger, unmarked, empty])
      expect(await isOwnDevicesGroup(other, INBOX)).toBe(false)
    const { tools } = device(Z, [handedOver, withStranger, good, unmarked, empty])
    expect((await ownDevicesGroups(tools, false)).map((item) => item.id)).toEqual(['good'])
  })

  it('reads the notes of every own group and writes to the one with the smallest id', async () => {
    const later = group('g2')
    const first = group('g1')
    await later.sendText(note(X, X, { name: 'X' }))
    await first.sendText(note(Y, Y, { letter: 'B', name: 'Y' }))
    const { tools } = device(Z, [later, first])
    expect((await notesOfGroups(tools, [later, first], false)).map((item) => item.name).sort()).toEqual(['X', 'Y'])
    await announceDevice(tools, { address: address('3'), name: 'Z', subject: subject('C') }, new Set([X, Y, Z]))
    expect(first.messages).toHaveLength(2)
    expect(later.messages).toHaveLength(1)
    const written = parseNote(String(first.messages[1]?.content.value))
    expect(written?.fields).toMatchObject({ installation: Z, name: 'Z', seen: [X, Y].sort() })
  })

  it('binds an installation only by a note it signed itself: the first binds, a later one only says what it read', async () => {
    const own = group('g1')
    // Y writes a note for X first: X's installation, Y's signature.
    await own.sendText(note(Y, X, { digit: '9', name: 'Forged' }))
    await own.sendText(note(X, X, { name: 'X' }))
    await own.sendText(note(X, X, { digit: '2', name: 'X renamed', seen: [Y] }))
    const { tools } = device(Z, [own])
    const [noteOfX] = await notesOfGroups(tools, [own], false)
    expect(noteOfX).toMatchObject({ address: address('1'), installation: X, name: 'X', seen: [Y] })
  })

  it('makes a group only when a sync that went through shows none, and writes nothing when its note is the same', async () => {
    const groups: FakeGroup[] = []
    const { calls, tools } = device(Z, groups)
    const me = { address: address('3'), name: 'Z', subject: subject('C') }
    await announceDevice(tools, me, new Set([Z]))
    expect(calls).toEqual(['sync', 'sync strict', 'create'])
    expect(groups[0]?.messages).toHaveLength(1)
    await announceDevice(tools, me, new Set([Z]))
    expect(groups).toHaveLength(1)
    expect(groups[0]?.messages).toHaveLength(1)
  })

  it('reads only signed notes of version 2 with a full installation id', () => {
    const body = {
      address: address('1'),
      installation: X,
      kind: 'lunko-device',
      name: 'X',
      seen: [],
      subject: subject('A'),
    }
    expect(parseNote(JSON.stringify({ ...body, v: 1 }))).toBeNull()
    expect(parseNote(JSON.stringify({ ...body, v: 2 }))).toBeNull()
    expect(parseNote(JSON.stringify({ ...body, installation: 'short', sig: 'ab', v: 2 }))).toBeNull()
    expect(parseNote(JSON.stringify({ ...body, sig: 'ab', v: 2 }))?.fields.installation).toBe(X)
  })
})
