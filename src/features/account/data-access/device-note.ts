import type { MessagingSession } from '@/adapters/messaging/xmtp'
import { loadDeviceKey } from '@/features/account/data-access/device-key'
import { hasRecoveryKey } from '@/features/account/data-access/recovery-store'
import { deviceSubject } from '@/features/account/util/device-subject'
import { deviceLabel } from '@/features/account/util/own-device-list'
import { readDeviceFacts } from '@/features/feedback/data-access/device-facts'
import { formatError } from '@/features/wallet/util/format-error'

// This phone's note in the hidden group of the account's own devices: its installation, its messaging address, its
// device key's name on Edge and its model, plus the other devices' notes it has read. The other devices list it by
// this note; Edge never learns the name. Only an account with a recovery key keeps such a group: before that the
// account is one phone.

/** W: a revoked device stops reading within seconds, not at once. */
export const REVOKE_WINDOW_MS = 15_000

let quietUntil = 0
let running: Promise<void> | null = null

/** This phone's name in the list of the account's devices: its model. */
export function thisDeviceName(): string {
  return deviceLabel(readDeviceFacts('en').model.slice(0, 40)) || 'Android'
}

/**
 * This phone just revoked a device: for W it sends no note, so the revoked one never reads it. The next session
 * start, or the list of devices looking again after W, sends it.
 */
export function holdDeviceNotes(): void {
  quietUntil = Date.now() + REVOKE_WINDOW_MS
}

/** Leaves this phone's note in the hidden group when it would say something new. Never throws. */
export function announceThisDevice(session: MessagingSession): Promise<void> {
  if (running) return running
  running = (async () => {
    if (!session.announceDevice || quietUntil > Date.now() || !(await hasRecoveryKey())) return
    const key = await loadDeviceKey()
    await session.announceDevice({ name: thisDeviceName(), subject: deviceSubject(key.publicKeyHex) })
  })()
    .catch((error: unknown) => {
      // The next start, or opening the list of devices, tries again.
      console.warn('[devices] note not sent:', formatError(error))
    })
    .finally(() => {
      running = null
    })
  return running
}
