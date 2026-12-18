import { atom } from 'nanostores'
import { sha256 } from '@noble/hashes/sha2.js'
import { AppState } from 'react-native'

import { askForNotifications, type ClientSettings, nativeWake } from '@/adapters/notifications/native'
import { openPhoneStore } from '@/adapters/storage/phone-store'
import { EDGE_URL } from '@/core/config'
import { $account, loadAccount } from '@/features/account/data-access/account-store'
import { deviceKeyFromSeed, peekDeviceKey } from '@/features/account/data-access/device-key'
import { EdgeError, refused } from '@/features/account/data-access/edge-account'
import { signedCall } from '@/features/account/data-access/edge-devices'
import {
  isRevokedHere,
  isRevokedKey,
  noteRevokedHere,
  onRevokedHere,
} from '@/features/account/data-access/revoked-here'
import { isWiping, readWipeMark } from '@/features/account/data-access/wipe-guard'
import { deviceSubject } from '@/features/account/util/device-subject'
import { fromHex, toHex } from '@/features/account/util/ed25519'
import { SIGNED_MESSAGE } from '@/features/account/util/signed-messages'
import { openSharedMessaging } from '@/features/messaging/data-access/shared-messaging'
import { $features } from '@/features/my-lunko/data-access/features-store'
import { copyIn, toUiLanguage } from '@/i18n/language'

import { NOTIFICATION_COPY } from './notification-copy'
import { nextNotice, type NoticeState } from './policy'

// The encrypted chat store is wiped with the account. The native service only
// holds a random generation used to discard late jobs after a sign-out.
const SLOT = 'inbox.wake.registration'
type Saved = NoticeState & {
  epoch: string
  subject: string
  route: string
  key: string
  client: ClientSettings
  active: boolean
  renewed: number
}
const store = () => openPhoneStore('lunko-chats')
function saved(): Saved | null {
  const raw = store().getString(SLOT)
  if (!raw) return null
  try {
    const entry = JSON.parse(raw) as Saved
    if (
      !entry?.epoch ||
      !entry.subject ||
      !entry.client?.key ||
      !entry.route ||
      !entry.key ||
      !entry.seen ||
      !Number.isFinite(entry.after)
    )
      return null
    return entry
  } catch {
    return null
  }
}

function write(entry: Saved) {
  if (isWiping() || readWipeMark()) throw new Error('Account unavailable')
  store().set(SLOT, JSON.stringify(entry))
}

type View = { on: boolean; busy: boolean; problem: 'permission' | 'unavailable' | 'failed' | 'removing' | null }
export const $notifications = atom<View>({ on: false, busy: false, problem: null })
let generation = 0
let tail = Promise.resolve()
function serial(work: () => Promise<void>) {
  const job = tail.then(work)
  tail = job.catch(() => undefined)
  return job
}

async function currentDevice() {
  if (isWiping() || readWipeMark() || $account.get().status !== 'ready') return null
  const savedKey = await peekDeviceKey()
  if (!savedKey || isWiping()) return null
  return { subject: deviceSubject(savedKey.publicKeyHex), device: await deviceKeyFromSeed(savedKey.seed) }
}

async function clientFor(identity: NonNullable<Awaited<ReturnType<typeof currentDevice>>>) {
  const result = await signedCall(
    '/devices/notifications',
    identity.device,
    (n) => SIGNED_MESSAGE.notifications('config', '', n),
    () => ({ action: 'config' }),
  )
  if (result.status !== 200) throw refused(result)
  const settings = result.body.client as ClientSettings
  if (!settings?.project || !settings.appId || !settings.sender || !settings.key) throw new Error('Not configured')
  return settings
}

const random = () => toHex(globalThis.crypto.getRandomValues(new Uint8Array(32)))
const same = (epoch: string) =>
  !isWiping() && !readWipeMark() && saved()?.epoch === epoch && $account.get().status === 'ready'

async function remove(entry: Saved) {
  const native = nativeWake()
  native?.stop()
  const identity = await currentDevice()
  const { project, appId, sender, key } = entry.client
  const jobs: Promise<unknown>[] = []
  if (native) jobs.push(native.unregister(project, appId, sender, key))
  if (identity?.subject === entry.subject) {
    jobs.push(
      signedCall(
        '/devices/notifications',
        identity.device,
        (n) => SIGNED_MESSAGE.notifications('disable', '', n),
        () => ({ action: 'disable' }),
      ).then((answer) => {
        if (answer.status !== 200 && answer.status !== 401) throw refused(answer)
      }),
    )
    jobs.push(openSharedMessaging().then((s) => s.disableWake?.()))
  }
  const results = await Promise.allSettled(jobs)
  if (results.some((r) => r.status === 'rejected')) return false
  if (same(entry.epoch)) store().remove(SLOT)
  return true
}

async function subscribe(
  entry: Saved,
  identity: NonNullable<Awaited<ReturnType<typeof currentDevice>>>,
  version: number,
) {
  const native = nativeWake()
  const check = () => {
    if (generation !== version || !same(entry.epoch) || !native?.permitted()) throw new Error('Cancelled')
  }
  check()
  if (!native) throw new Error('Unsupported')
  const { project, appId, sender, key } = entry.client
  const token = await native.register(project, appId, sender, key)
  check()
  const fields = { route: entry.route, key: entry.key, token }
  const payload = toHex(sha256(new TextEncoder().encode([fields.route, fields.key, token].join('\n'))))
  const answer = await signedCall(
    '/devices/notifications',
    identity.device,
    (n) => SIGNED_MESSAGE.notifications('enable', payload, n),
    () => ({ action: 'enable', ...fields }),
  )
  if (answer.status !== 200 || answer.body.ok !== true) throw refused(answer)
  check()
  const session = await openSharedMessaging()
  if (!session.enableWake) throw new Error('Unsupported')
  check()
  await session.enableWake(EDGE_URL + '/notifications/wake/' + entry.route, fromHex(entry.key))
  check()
  write({ ...entry, renewed: Date.now(), active: true })
  native.activate(entry.epoch)
}

/** Called only by the confirmation button. Never by start, resume or a push. */
export function chooseNotifications(on: boolean) {
  const version = ++generation
  if (!on) nativeWake()?.stop()
  $notifications.set({ on: false, busy: true, problem: null })
  return serial(async () => {
    const native = nativeWake()
    let entry = saved()
    let problem: View['problem'] = null
    try {
      if (version !== generation) return
      if (!on) {
        if (entry) {
          write({ ...entry, active: false })
          if (!(await remove(entry))) problem = 'removing'
        }
        return
      }
      if (!native?.available()) {
        problem = 'unavailable'
        return
      }
      if (!(await askForNotifications()) || !native.permitted()) {
        problem = 'permission'
        return
      }
      const identity = await currentDevice()
      if (!identity || !EDGE_URL.startsWith('https://')) throw new Error('Unavailable')
      if (entry && !(await remove(entry))) {
        problem = 'removing'
        return
      }
      entry = null
      const client = await clientFor(identity)
      if (version !== generation || isWiping()) return
      entry = {
        epoch: random(),
        subject: identity.subject,
        route: random(),
        key: random(),
        client,
        active: false,
        after: Date.now(),
        seen: {},
        renewed: 0,
      }
      write(entry)
      await subscribe(entry, identity, version)
    } catch {
      problem = 'failed'
      if (entry && same(entry.epoch)) {
        write({ ...entry, active: false })
        if (!(await remove(entry).catch(() => false))) problem = 'removing'
      }
    } finally {
      if (version === generation) $notifications.set({ on: saved()?.active === true, busy: false, problem })
    }
  })
}

export function suspendNotifications() {
  generation++
  nativeWake()?.stop()
  $notifications.set({ on: false, busy: false, problem: null })
  // Do not wait on the network before a local wipe. Device revocation or
  // account deletion also removes the registration in Edge's transaction.
  const entry = saved()
  if (!entry) return
  const { project, appId, sender, key } = entry.client
  void nativeWake()
    ?.unregister(project, appId, sender, key)
    .catch(() => undefined)
}

/** This phone was revoked: no alerts from now on. The messaging session takes its own registration back. */
function dropForRevoked() {
  suspendNotifications()
  store().remove(SLOT)
}
onRevokedHere(dropForRevoked)

export async function syncNotifications(job?: { epoch: string; refresh: boolean }) {
  await loadAccount()
  await serial(async () => {
    const native = nativeWake()
    const entry = saved()
    const version = generation
    if (!native || !entry || !same(entry.epoch) || (job && job.epoch !== entry.epoch)) return
    if (!entry.active || !native.permitted()) {
      write({ ...entry, active: false })
      const removed = await remove(entry).catch(() => false)
      $notifications.set({ on: false, busy: false, problem: removed ? null : 'removing' })
      return
    }
    if (await isRevokedHere()) {
      dropForRevoked()
      return
    }
    const identity = await currentDevice()
    if (identity?.subject !== entry.subject) {
      suspendNotifications()
      store().remove(SLOT)
      return
    }
    try {
      if (job?.refresh || Date.now() - entry.renewed > 24 * 3600_000) {
        await subscribe(entry, identity, version)
      }
      if (generation !== version || !same(entry.epoch)) return
      $notifications.set({ on: true, busy: false, problem: null })
      if (!job || job.refresh || AppState.currentState === 'active') return
      // Verify revocation before opening the inbox, even if its local token is cached.
      await clientFor(identity)
      if (generation !== version || !same(entry.epoch)) return
      const chats = await (await openSharedMessaging()).chats()
      const read = JSON.parse(openPhoneStore('lunko-layout').getString('seen-chats') ?? '{}') as Record<string, number>
      const next = nextNotice(chats, entry, read, $features.get())
      const current = saved()
      if (!current?.active || current.epoch !== entry.epoch || generation !== version || !same(entry.epoch)) return
      const account = $account.get()
      if (account.status !== 'ready') return
      if (next.notice && String(AppState.currentState) !== 'active') {
        const copy = copyIn(NOTIFICATION_COPY, toUiLanguage(account.profile.language))
        const quiet = next.notice === 'request'
        native.show(entry.epoch, quiet ? copy.request : copy.message, quiet ? copy.requestsChannel : copy.title, quiet)
      }
      write({ ...current, seen: next.seen })
    } catch (error) {
      if (isRevokedKey(error)) await noteRevokedHere()
      if (error instanceof EdgeError && (error.status === 401 || error.status === 403)) {
        suspendNotifications()
        store().remove(SLOT)
      }
    }
  })
}
