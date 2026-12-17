import type { InboxDevices, OwnDeviceNote } from '@/adapters/messaging/port'

// The list «Menu → Devices» shows, made from three sources that are each not enough alone:
// Lunko Edge lists device keys by their `k1_` names, when each was added and revoked, without
// names; the messaging network lists the inbox's installations; the hidden group of own devices holds each
// device's note binding its installation to its key and naming it.
//
// States:
// - connecting: its installation is in the inbox and its check is not done: no note yet, or a note younger than W;
//   this phone: no other device has confirmed its note (or, alone, its note is younger than W);
// - active: its note is read here (this phone: confirmed by another device, or alone and older than W);
// - revoking: the recovery key closed it less than W ago, or its key on Edge is still open;
// - revoked: closed both in the inbox and on Edge, more than W ago;
// - wiped: it left by itself — its key on Edge is closed, its installation still sits in the inbox without keys.

export type DeviceState = 'connecting' | 'active' | 'revoking' | 'revoked' | 'wiped'

export interface EdgeDeviceEntry {
  readonly subject: string
  readonly addedAt: string
  readonly revokedAt: string | null
  readonly self: boolean
}

export interface OwnDevice {
  /** Stable for the list: the installation, else the key's name. */
  readonly id: string
  /** Its model as it named itself; empty when it never wrote a note. */
  readonly name: string
  readonly self: boolean
  readonly state: DeviceState
  readonly addedAt: Date | null
  /** What the recovery key closes for it. */
  readonly target: {
    readonly installation: string | null
    readonly address: string | null
    readonly subject: string | null
  }
  /** Something of it is still open: «Revoke» (a wiped one: «Close with the code») has work to do. */
  readonly closable: boolean
}

export interface DeviceSources {
  readonly edge: readonly EdgeDeviceEntry[]
  /** Null when the chats did not open (no network): then the list leans on Edge alone. */
  readonly inbox: InboxDevices | null
  readonly notes: readonly OwnDeviceNote[]
  /** This phone's key on Edge (`k1_…`). */
  readonly selfSubject: string
  readonly selfName: string
  /** The account has a recovery key (and so a group of own devices). */
  readonly recovery: boolean
  /** Devices this phone revoked, by id, with the time it did. */
  readonly revokedHere: ReadonlyMap<string, number>
  readonly now: number
  readonly window: number
}

// Never expose build fingerprints or emulator identifiers, including older notes.
export function deviceLabel(name: string): string {
  const clean = name.trim()
  if (/(?:^|[ _-])(?:sdk|generic|emulator|gphone\d*|x86|arm64|aosp)(?:[ _-]|$)/i.test(clean) || clean.includes('_'))
    return ''
  return clean
}

const ORDER: Record<DeviceState, number> = { active: 1, connecting: 1, revoked: 4, revoking: 3, wiped: 2 }

function dateOf(value: string | number | null | undefined): Date | null {
  if (value === null || value === undefined) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

/** The account's devices in the order the list shows them: this phone first, then open ones, newest first. */
export function ownDeviceList(sources: DeviceSources): OwnDevice[] {
  const { edge, inbox, notes, now, window } = sources
  const selfInstallation = inbox?.installations.find((item) => item.own)?.id ?? null
  const installed = new Map((inbox?.installations ?? []).map((item) => [item.id, item]))
  const keyOf = new Map(edge.map((item) => [item.subject, item]))
  const present = (installation: string) => (inbox ? installed.has(installation) : true)
  const devices: OwnDevice[] = []

  // Other devices with a note.
  const otherNotes = notes.filter(
    (note) => note.installation !== selfInstallation && note.subject !== sources.selfSubject,
  )
  for (const note of otherNotes) {
    const key = keyOf.get(note.subject) ?? null
    const keyOpen = key !== null && key.revokedAt === null
    const inInbox = present(note.installation)
    const closedAt = sources.revokedHere.get(note.installation) ?? (key?.revokedAt ? Date.parse(key.revokedAt) : null)
    let state: DeviceState
    if (inInbox && keyOpen) state = now - note.at < window ? 'connecting' : 'active'
    else if (inInbox) state = 'wiped'
    else if (keyOpen || (closedAt !== null && now - closedAt < window)) state = 'revoking'
    else state = 'revoked'
    devices.push({
      addedAt: dateOf(key?.addedAt ?? installed.get(note.installation)?.createdAt ?? note.at),
      closable: inInbox || keyOpen,
      id: note.installation,
      name: deviceLabel(note.name),
      self: false,
      state,
      target: { address: note.address, installation: note.installation, subject: note.subject },
    })
  }

  // Installations and open keys no note names: devices still connecting, or ones that never wrote a note. An
  // installation and a key are paired in the order they came, the way a joining device makes them.
  const named = new Set(notes.map((note) => note.installation))
  const namedKeys = new Set(notes.map((note) => note.subject))
  const loose = [...installed.values()]
    .filter((item) => !item.own && !named.has(item.id))
    .sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0))
  const looseKeys = edge
    .filter(
      (item) =>
        !item.self && item.revokedAt === null && !namedKeys.has(item.subject) && item.subject !== sources.selfSubject,
    )
    .sort((a, b) => Date.parse(a.addedAt) - Date.parse(b.addedAt))
  for (let index = 0; index < Math.max(loose.length, looseKeys.length); index += 1) {
    const installation = loose[index] ?? null
    const key = looseKeys[index] ?? null
    const id = installation?.id ?? key?.subject ?? `loose-${index}`
    const revokedAt = sources.revokedHere.get(id)
    devices.push({
      addedAt: dateOf(key?.addedAt ?? installation?.createdAt),
      closable: true,
      id,
      name: '',
      self: false,
      state: revokedAt !== undefined && now - revokedAt < window ? 'revoking' : 'connecting',
      target: { address: null, installation: installation?.id ?? null, subject: key?.subject ?? null },
    })
  }

  // This phone: confirmed when another open device lists its note as read; alone, once its note is older than W.
  const mine = notes.find((note) => note.installation === selfInstallation) ?? null
  const othersOpen = devices.filter((device) => device.state === 'active' || device.state === 'connecting')
  let selfState: DeviceState = 'active'
  if (sources.recovery) {
    if (!mine) selfState = 'connecting'
    else if (othersOpen.length === 0) selfState = now - mine.at < window ? 'connecting' : 'active'
    else {
      const confirmed = otherNotes.some(
        (note) => present(note.installation) && selfInstallation !== null && note.seen.includes(selfInstallation),
      )
      selfState = confirmed ? 'active' : 'connecting'
    }
  }
  const selfKey = edge.find((item) => item.self) ?? keyOf.get(sources.selfSubject) ?? null
  const self: OwnDevice = {
    addedAt: dateOf(selfKey?.addedAt ?? (selfInstallation ? installed.get(selfInstallation)?.createdAt : null)),
    closable: false,
    id: selfInstallation ?? sources.selfSubject,
    name: deviceLabel(sources.selfName),
    self: true,
    state: selfState,
    target: { address: null, installation: selfInstallation, subject: sources.selfSubject },
  }

  const time = (device: OwnDevice) => device.addedAt?.getTime() ?? 0
  devices.sort((a, b) => ORDER[a.state] - ORDER[b.state] || time(b) - time(a))
  return [self, ...devices]
}
