// The hidden group of the account's own devices, the same for the app and for Node (no imports: the app's adapter
// and the test against a local messaging server pass in the library's calls).
//
// Each device writes a note there: who it is in the messaging network and on Lunko Edge, the name it gives itself
// and which other devices' notes it has read. The list «Menu → Devices» is made from these notes.
//
// - A group counts as the account's own only when it carries the devices mark, every member is this inbox and this
//   inbox made it. A group a stranger made, even one the stranger handed over and left, never counts: its notes are
//   not read and nothing is written to it. The maker is the same on every device; who added a device is not (in a
//   group handed over, the account's first phone was added by the stranger, a later device by that phone), and two
//   devices that disagree on which groups are own write where the other never reads.
// - Two devices can each make a group before either sees the other's (a device that joins makes one before the first
//   device has added it to its own). So every device reads the notes of all own groups and writes to one chosen the
//   same way everywhere: the smallest group id. The age of a group cannot choose it: a group that came by invitation
//   has the local time of joining, which differs from device to device.
// - A message does not say which installation sent it. So a note is signed with the installation key of the
//   installation it is about, and only a note whose signature that installation's key verifies counts: no device can
//   write a note for another one.

/** The appData of the hidden group of the account's own devices; no space reads it (it has no title). */
export const DEVICES_GROUP = '{"lunko":"devices","v":1}'
const NOTE_KIND = 'lunko-device'
/** Notes are signed since version 2; an unsigned note is not read. */
const NOTE_VERSION = 2
/** How many messages of a group one read takes. */
export const NOTES_PAGE = 100

/** A device's note as read: the same shape as `OwnDeviceNote` in port.ts. */
export interface DeviceNote {
  readonly installation: string
  readonly address: string
  readonly subject: string
  readonly name: string
  readonly seen: readonly string[]
  /** When its first note was sent, ms. */
  readonly at: number
}

/** What a group of the library offers here. */
export interface DevicesGroupLike {
  readonly id: string
  readonly creatorInboxId: string | null
  state(): Promise<{ readonly appData: string }>
  members(): Promise<readonly { readonly inboxId: string }[]>
  sync(): Promise<unknown>
  sendText(text: string): Promise<unknown>
}

/** A message of a group as read here. */
export interface NoteMessage {
  readonly id: string
  readonly senderInboxId: string
  readonly sentAt: { readonly ns: bigint }
  readonly content: { readonly kind: string; readonly value?: unknown }
}

/** The library's calls this module needs, for one client. */
export interface DevicesTools<G extends DevicesGroupLike> {
  readonly inboxId: string
  readonly installationId: string
  /** Syncs the conversations (a failure throws when `strict`) and lists the groups this phone is in. */
  listGroups(strict: boolean): Promise<G[]>
  /** A new group with this inbox alone, carrying the devices mark. */
  createGroup(): Promise<G>
  /** Messages of `group` oldest first, sent after `afterNs` (all when null), at most `limit`. */
  readPage(group: G, afterNs: bigint | null, limit: number): Promise<readonly NoteMessage[]>
  /** Signs `text` with this installation's key. */
  sign(text: string): Promise<Uint8Array>
  /** Whether `signature` of `text` is the installation `installation`'s (its id is its public key). */
  verify(text: string, signature: Uint8Array, installation: string): Promise<boolean>
}

/** A device's name as shown: no control or direction marks, at most 40 characters. */
export function cleanDeviceName(name: string): string {
  let out = ''
  for (const char of name) {
    const code = char.codePointAt(0) ?? 0
    const control = code < 0x20 || (code >= 0x7f && code <= 0x9f)
    const direction =
      code === 0x200e || code === 0x200f || (code >= 0x202a && code <= 0x202e) || (code >= 0x2066 && code <= 0x2069)
    if (!control && !direction) out += char
  }
  return out.trim().slice(0, 40)
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

function fromHex(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) bytes[index] = parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  return bytes
}

/** What a note signs: its fields in one fixed order, exactly as they travel. */
function signedText(fields: {
  address: string
  installation: string
  name: string
  seen: readonly string[]
  subject: string
}): string {
  const { address, installation, name, seen, subject } = fields
  return JSON.stringify({ address, installation, kind: NOTE_KIND, name, seen, subject, v: NOTE_VERSION })
}

/** A note's fields and its signature as they came, before the signature is checked; null for anything else. */
export function parseNote(text: string): {
  fields: { address: string; installation: string; name: string; seen: string[]; subject: string }
  signature: Uint8Array
} | null {
  try {
    const value = JSON.parse(text) as Record<string, unknown>
    if (value.kind !== NOTE_KIND || value.v !== NOTE_VERSION) return null
    const { installation, address, subject, name, seen, sig } = value
    if (typeof installation !== 'string' || typeof address !== 'string' || typeof subject !== 'string') return null
    if (typeof name !== 'string' || typeof sig !== 'string' || !Array.isArray(seen)) return null
    if (!/^[0-9a-f]{64}$/.test(installation) || !/^0x[0-9a-f]{40}$/.test(address)) return null
    if (!/^k1_[A-Za-z0-9_-]{32}$/.test(subject) || !/^[0-9a-f]{2,256}$/.test(sig) || sig.length % 2 !== 0) return null
    if (seen.length > 100 || !seen.every((item): item is string => typeof item === 'string')) return null
    return { fields: { address, installation, name, seen, subject }, signature: fromHex(sig) }
  } catch {
    return null
  }
}

/** Whether `group` is one of the account's own groups of devices. */
export async function isOwnDevicesGroup(group: DevicesGroupLike, inboxId: string): Promise<boolean> {
  if (group.creatorInboxId !== inboxId) return false
  const [state, members] = await Promise.all([group.state(), group.members().catch(() => null)])
  if (state.appData !== DEVICES_GROUP || !members || members.length === 0) return false
  return members.every((member) => member.inboxId === inboxId)
}

/** The account's own groups of devices this phone is in, smallest id first: the first is the one written to. */
export async function ownDevicesGroups<G extends DevicesGroupLike>(
  tools: DevicesTools<G>,
  strict: boolean,
): Promise<G[]> {
  const groups = await tools.listGroups(strict)
  const own: G[] = []
  for (const group of groups) if (await isOwnDevicesGroup(group, tools.inboxId)) own.push(group)
  return own.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/**
 * The notes of all `groups`, one per installation: the first signed note binds an installation to its key, address
 * and name; a later one only says what it has read. Only this inbox's messages are read, and of them only notes the
 * installation they are about signed. `strict`: a group that does not sync throws.
 */
export async function notesOfGroups<G extends DevicesGroupLike>(
  tools: DevicesTools<G>,
  groups: readonly G[],
  strict: boolean,
): Promise<DeviceNote[]> {
  const found: { at: bigint; fields: NonNullable<ReturnType<typeof parseNote>>['fields']; signature: Uint8Array }[] = []
  const read = new Set<string>()
  for (const group of groups) {
    if (strict) await group.sync()
    else await group.sync().catch(() => undefined)
    let after: bigint | null = null
    for (;;) {
      // One nanosecond back, so a message sent in the same instant as the last one read is not skipped.
      const page = await tools.readPage(group, after === null ? null : after - 1n, NOTES_PAGE)
      let fresh = 0
      for (const message of page) {
        if (read.has(message.id)) continue
        read.add(message.id)
        fresh += 1
        after = message.sentAt.ns
        if (message.senderInboxId !== tools.inboxId || message.content.kind !== 'text') continue
        if (typeof message.content.value !== 'string') continue
        const note = parseNote(message.content.value)
        if (note) found.push({ at: message.sentAt.ns, ...note })
      }
      if (page.length < NOTES_PAGE || fresh === 0) break
    }
  }
  found.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  const notes = new Map<string, DeviceNote>()
  for (const { at, fields, signature } of found) {
    if (!(await tools.verify(signedText(fields), signature, fields.installation).catch(() => false))) continue
    const first = notes.get(fields.installation)
    if (first) {
      notes.set(fields.installation, { ...first, seen: fields.seen.slice(0, 100) })
      continue
    }
    notes.set(fields.installation, {
      address: fields.address,
      at: Number(at / 1_000_000n),
      installation: fields.installation,
      name: cleanDeviceName(fields.name),
      seen: fields.seen.slice(0, 100),
      subject: fields.subject,
    })
  }
  return [...notes.values()]
}

/**
 * This device's note: written when something in it changed (its key, its name or the notes it has read), to the
 * own group with the smallest id. A group is made only when none is there after a sync that went through.
 * `present`: the installations still in the inbox; only their notes count as read, so a revoked device is not
 * confirmed.
 */
export async function announceDevice<G extends DevicesGroupLike>(
  tools: DevicesTools<G>,
  device: { address: string; subject: string; name: string },
  present: ReadonlySet<string>,
): Promise<void> {
  let groups = await ownDevicesGroups(tools, false)
  if (groups.length === 0) groups = await ownDevicesGroups(tools, true)
  const target = groups[0] ?? (await tools.createGroup())
  const notes = groups.length > 0 ? await notesOfGroups(tools, groups, false) : []
  const mine = notes.find((note) => note.installation === tools.installationId)
  const seen = notes
    .filter((note) => note.installation !== tools.installationId && present.has(note.installation))
    .map((note) => note.installation)
    .sort()
  const name = cleanDeviceName(device.name)
  const same =
    mine &&
    mine.subject === device.subject &&
    mine.name === name &&
    mine.address === device.address &&
    mine.seen.length === seen.length &&
    [...mine.seen].sort().every((item, index) => item === seen[index])
  if (same) return
  const fields = { address: device.address, installation: tools.installationId, name, seen, subject: device.subject }
  const text = signedText(fields)
  const signature = await tools.sign(text)
  await target.sendText(JSON.stringify({ ...JSON.parse(text), sig: toHex(signature) }))
}
