import { loadDeviceKey } from '@/features/account/data-access/device-key'
import {
  announceThisDevice,
  holdDeviceNotes,
  REVOKE_WINDOW_MS,
  thisDeviceName,
} from '@/features/account/data-access/device-note'
import {
  DevicesUnsupportedError,
  listDevicesOnEdge,
  revokeDevicesOnEdge,
} from '@/features/account/data-access/edge-devices'
import { isRevokedKey, noteRevokedHere } from '@/features/account/data-access/revoked-here'
import { deviceSubject } from '@/features/account/util/device-subject'
import { type OwnDevice, ownDeviceList } from '@/features/account/util/own-device-list'
import { deriveRecoveryKeys } from '@/features/account/util/recovery-keys'
import { openSharedMessaging } from '@/features/messaging/data-access/shared-messaging'

export type { DeviceState, OwnDevice } from '@/features/account/util/own-device-list'

// «Menu → Devices»: the account's devices from Lunko Edge, the inbox and the hidden group of own devices
// (own-device-list.ts says how), and revoking one with the recovery key — first in the inbox, then on Edge.

export type OwnDevicesView =
  /** Edge does not keep devices yet: the list is this phone alone, with nothing to do. */
  | { readonly status: 'unsupported'; readonly devices: readonly OwnDevice[] }
  | { readonly status: 'ready'; readonly recovery: boolean; readonly devices: readonly OwnDevice[] }

/** The devices this phone revoked in this run, with the time: they show «Revoking…» for W. */
const revokedHere = new Map<string, number>()

/** The list as it stands now. Sends this phone's note first, so the other devices' check moves on too. */
export async function readOwnDevices(): Promise<OwnDevicesView> {
  const key = await loadDeviceKey()
  const selfSubject = deviceSubject(key.publicKeyHex)
  const selfName = thisDeviceName()
  let edge: Awaited<ReturnType<typeof listDevicesOnEdge>>
  try {
    edge = await listDevicesOnEdge(key)
  } catch (error) {
    if (isRevokedKey(error)) await noteRevokedHere()
    if (!(error instanceof DevicesUnsupportedError)) throw error
    const alone = ownDeviceList({
      edge: [],
      inbox: null,
      notes: [],
      now: Date.now(),
      recovery: false,
      revokedHere,
      selfName,
      selfSubject,
      window: REVOKE_WINDOW_MS,
    })
    return { devices: alone, status: 'unsupported' }
  }
  const session = await openSharedMessaging().catch(() => null)
  if (session && edge.recovery) await announceThisDevice(session)
  const [inbox, notes] = await Promise.all([
    session?.inboxDevices ? session.inboxDevices().catch(() => null) : Promise.resolve(null),
    session?.ownDevices && edge.recovery ? session.ownDevices().catch(() => []) : Promise.resolve([]),
  ])
  const devices = ownDeviceList({
    edge: edge.devices,
    inbox,
    notes,
    now: Date.now(),
    recovery: edge.recovery,
    revokedHere,
    selfName,
    selfSubject,
    window: REVOKE_WINDOW_MS,
  })
  return { devices, recovery: edge.recovery, status: 'ready' }
}

/**
 * Revokes one device with the recovery key: its installation and identity leave the inbox (a device whose note
 * never came takes the identities no other device's note names), then Edge closes its key. A step already done is
 * skipped, so a failed revoke is simply run again.
 */
export async function revokeOwnDevice(device: OwnDevice, recoveryKey: Uint8Array): Promise<void> {
  if (device.self) throw new Error('a phone does not revoke itself')
  const keys = deriveRecoveryKeys(recoveryKey)
  const { address, installation, subject } = device.target
  // A key alone (its installation never came) may still have its identity in the inbox: that leaves as well.
  const session = await openSharedMessaging()
  if (!session.revokeDevice) throw new Error('this messaging session cannot revoke a device')
  await session.revokeDevice(keys.identity, { address, installation })
  if (subject) {
    const list = await listDevicesOnEdge()
    const open = list.devices.some((item) => item.subject === subject && item.revokedAt === null)
    if (open) await revokeDevicesOnEdge([subject], keys.edge)
  }
  revokedHere.set(device.id, Date.now())
  holdDeviceNotes()
}
