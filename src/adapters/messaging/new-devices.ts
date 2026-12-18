// A text this app sends is kept on the phone first and handed to the server after (`prepareText`, then
// `publishText`). The messaging library brings a member's new devices into a chat only when something is sent the
// plain way, and then before it; a kept text goes out before them, so a new device never reads it. Once a text is
// kept, even a plain send hands it out first. A phone back with the recovery key after the account was deleted on the
// old one has no device of its own left to bring it into its chats: without this, the first text each of its people
// sends it is lost on it.
//
// So when a kept text is about to go, the chat is checked for a device of a member it may not hold yet. If there is
// one, the kept text is cancelled, one message goes the plain way and brings the devices in, and the text is kept
// again and goes after it. That message is the hidden hello with this account's @name (MessagingOptions.
// newDeviceHello), so a phone that came back and knows nobody learns who writes; a bot, or a phone with no account
// yet, sends a read receipt. Neither shows anything in a chat.
// A device that left its member's inbox (revoked) goes the same way: the chat still holds it until a plain send, and a
// kept text goes out before that change, so the revoked device would read it, however late it is sent. The phone
// remembers a one-to-one chat's devices; one the network no longer names takes the plain message first too. Within
// `GONE_SURE_MS` of finding it this repeats for each text: the library may have checked the chat a moment before the
// revoke, and then it does not look again at once.
// A failed or incomplete check leaves the text queued for retry. For a direct chat, the first check treats every
// other installation as new: neither a device clock nor the last activity of the chat proves membership.
//
// Between the cancel and the keep the library has no copy of the text: the app holds it (`HeldTexts`), and the next
// start keeps it again if the app was stopped in between (`keepHeldAgain`), so it goes out with the other unsent texts.
//
// This file imports nothing: the messaging server's tests run it against a real node.

/** Time allowed to verify membership before leaving a text queued. */
export const NEW_DEVICE_CHECK_MS = 3_000

/** How long after finding a device gone each kept text still takes a plain message first. */
export const GONE_SURE_MS = 15_000

/** A moment as the library gives it, in nanoseconds. */
export interface NanoMoment {
  readonly ns: bigint
}

/** An inbox's devices as the network knows them. */
export interface InboxDevices {
  readonly inboxId: string
  readonly installations: readonly { readonly id: string; readonly createdAt?: NanoMoment }[]
}

export type HeldDevices = { readonly ids: ReadonlySet<string> }

/** A chat as the check sees it. */
export interface WatchedChat {
  readonly id: string
  /** The inboxes in the chat, this one included. */
  memberInboxIds(): Promise<readonly string[]>
  heldDevices(): Promise<HeldDevices>
  /** Keeps devices the chat holds for the next check: a one-to-one chat, where the library names none. */
  remember?(devices: readonly string[]): void
  /** Forgets devices that left the chat. */
  forget?(devices: readonly string[]): void
}

/** The devices the phone knows each one-to-one chat holds; kept with the account's other data on the phone. */
export interface ChatDevicesMemory {
  /** Null: nothing remembered for the chat yet. */
  read(chatId: string): ReadonlySet<string> | null
  add(chatId: string, devices: readonly string[]): void
  remove(chatId: string, devices: readonly string[]): void
}

/** Every device of the chat's members but this phone, once each. */
function devicesOfMembers(network: readonly (InboxDevices | undefined)[], ownDevice: string): string[] {
  const devices = network.flatMap((inbox) => inbox?.installations ?? []).map((device) => device.id)
  return [...new Set(devices)].filter((device) => device !== ownDevice)
}

/** The devices of the chat's members that the chat may not hold yet; `ownDevice` is this phone, always in it. */
export function devicesNotHeld(
  network: readonly (InboxDevices | undefined)[],
  held: HeldDevices,
  ownDevice: string,
): string[] {
  return devicesOfMembers(network, ownDevice).filter((id) => !held.ids.has(id))
}

/** The devices the chat still holds although their member's inbox no longer does: revoked ones. */
export function devicesGone(
  network: readonly (InboxDevices | undefined)[],
  held: HeldDevices,
  ownDevice: string,
): string[] {
  const present = new Set(devicesOfMembers(network, ownDevice))
  return [...held.ids].filter((id) => id !== ownDevice && !present.has(id))
}

/** A group's devices, as the library's group gives them. */
export async function heldByGroup(group: {
  membershipCapabilities(): Promise<{
    readonly members: readonly { readonly installations: readonly { readonly installationId: string }[] }[]
  }>
}): Promise<HeldDevices> {
  const { members } = await group.membershipCapabilities()
  return { ids: new Set(members.flatMap((member) => member.installations.map((device) => device.installationId))) }
}

// A chat without a trusted record gets one introduction, even with clock skew.
export async function heldByDm(dm: { readonly id: string }, memory?: ChatDevicesMemory): Promise<HeldDevices> {
  return { ids: memory?.read(dm.id) ?? new Set<string>() }
}

/** Serialize the native writes of each peer. A direct send may flush pending
 * texts, so it must not enter while their device check is in progress. */
export function chatWriteQueue() {
  const tails = new Map<string, Promise<void>>()
  return async function run<T>(peer: string, write: () => Promise<T>): Promise<T> {
    const before = tails.get(peer)
    let release!: () => void
    const tail = new Promise<void>((resolve) => {
      release = resolve
    })
    tails.set(peer, tail)
    try {
      if (before) await before
      return await write()
    } finally {
      if (tails.get(peer) === tail) tails.delete(peer)
      release()
    }
  }
}

/**
 * Cancels a kept text of this phone, with the library's delete, unless the server has it already (`isSent`): for a
 * text the server has, that delete takes it back from everyone, for good. A text a sync sent meanwhile stays as it
 * went. A local delete is no way around it: the library still sends a kept text deleted only on the phone.
 */
export async function cancelKept(
  conversation: { deleteMessage(id: string): Promise<string> },
  id: string,
  isSent: () => Promise<boolean>,
): Promise<boolean> {
  if (await isSent()) return false
  await conversation.deleteMessage(id)
  return true
}

/** Looks for the devices a chat may not hold yet, and remembers the ones brought in during this run. */
export interface NewDeviceCheck {
  /**
   * The devices to bring in or take out before a kept text goes; none: it goes as it is. Rejects on timeout, missing
   * inbox or network failure.
   */
  find(chat: WatchedChat): Promise<string[]>
  /** A plain send went out after these were found: the chat holds the new ones and not the revoked ones now. */
  broughtIn(chat: WatchedChat, devices: readonly string[]): void
}

export function newDeviceCheck(
  devicesOf: (inboxIds: readonly string[]) => Promise<readonly (InboxDevices | undefined)[]>,
  ownDevice: string,
  limitMs: number = NEW_DEVICE_CHECK_MS,
  now: () => number = Date.now,
): NewDeviceCheck {
  const brought = new Set<string>()
  /** When a device of a chat was first found gone. */
  const goneSince = new Map<string, number>()
  const key = (chat: WatchedChat, device: string) => `${chat.id} ${device}`
  return {
    async find(chat) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Device check timed out')), limitMs)
      })
      try {
        const [ids, network, held] = await Promise.race([
          late,
          (async () => {
            const ids = await chat.memberInboxIds()
            const [network, held] = await Promise.all([devicesOf(ids), chat.heldDevices()])
            return [ids, network, held] as const
          })(),
        ])
        if (
          !ids.length ||
          ids.some((id) => !network.some((info) => info?.inboxId === id && info.installations.length > 0))
        ) {
          throw new Error('Device check incomplete')
        }
        const missing = devicesNotHeld(network, held, ownDevice)
        const known = devicesOfMembers(network, ownDevice).filter((device) => !missing.includes(device))
        if (known.length) chat.remember?.(known)
        const gone = devicesGone(network, held, ownDevice)
        for (const device of gone) {
          const since = goneSince.get(key(chat, device))
          // A clock set back since then proves nothing: the wait starts again.
          if (since === undefined || since > now()) goneSince.set(key(chat, device), now())
        }
        return [...missing.filter((device) => !brought.has(key(chat, device))), ...gone]
      } finally {
        clearTimeout(timer)
      }
    },
    broughtIn(chat, devices) {
      const added = devices.filter((device) => !goneSince.has(key(chat, device)))
      for (const device of added) brought.add(key(chat, device))
      if (added.length) chat.remember?.(added)
      const left = devices.filter((device) => now() - (goneSince.get(key(chat, device)) ?? now()) >= GONE_SURE_MS)
      for (const device of left) goneSince.delete(key(chat, device))
      if (left.length) chat.forget?.(left)
    },
  }
}

/** A chat with a kept text, as `publishKept` needs it. */
export interface ChatWithKeptText extends WatchedChat {
  /** Cancels a kept text the server does not have (`cancelKept`). False when the server has it: it stays as it went. */
  cancel(id: string): Promise<boolean>
  /** Sends one message the plain way: the hello, or a read receipt. */
  introduce(): Promise<unknown>
  /** Keeps `text` on the phone as a text not sent yet; resolves with its id. */
  keep(text: string): Promise<string>
  publish(id: string): Promise<void>
  /** The app holds the text from just before the cancel (`HeldTexts`) ... */
  hold?(id: string, text: string): void
  /** ... until it is kept again, or the cancel did not happen. */
  release?(id: string): void
}

/**
 * Hands a kept text to the server, after the devices the chat may not hold yet or should hold no more (see the top of
 * this file). Resolves with the id the text went out under. A text kept again gets a new id: `keptAgain` hears it at once, even when the
 * plain send fails and the error comes back, so a later try sends the text that is kept now.
 */
export async function publishKept(
  chat: ChatWithKeptText,
  check: NewDeviceCheck,
  id: string,
  text: string,
  keptAgain: (id: string) => void = () => undefined,
): Promise<string> {
  const missing = await check.find(chat)
  if (missing.length === 0) {
    await chat.publish(id)
    return id
  }
  chat.hold?.(id, text)
  if (!(await chat.cancel(id))) {
    chat.release?.(id)
    return id
  }
  let again = id
  try {
    await chat.introduce()
    check.broughtIn(chat, missing)
  } finally {
    again = await chat.keep(text)
    chat.release?.(id)
    keptAgain(again)
  }
  await chat.publish(again)
  return again
}

/** A text the app holds while the library has no copy of it: from the cancel of `publishKept` to its keep. */
export interface HeldText {
  /** The id it was kept under before the cancel. */
  readonly id: string
  readonly peerInboxId: string
  readonly text: string
  /** When the app took it, in milliseconds: a copy kept again is newer. */
  readonly atMs: number
}

/** The held texts, kept on the phone with the account's other data, so a stopped app loses none. */
export interface HeldTexts {
  list(): readonly HeldText[]
  put(text: HeldText): void
  drop(id: string): void
}

/** A one-to-one chat as `keepHeldAgain` reads it. */
export interface ChatOfHeldText {
  /** The library still has a message with this id: the cancel did not happen. */
  has(id: string): Promise<boolean>
  /** A text of mine with these words, kept or sent at `atMs` or later: the keep did happen. */
  keptSince(text: string, atMs: number): Promise<boolean>
  keep(text: string): Promise<string>
}

/**
 * After a start, before the unsent texts are read: a held text the library has no copy of (the app was stopped
 * between the cancel and the keep) is kept again, and goes out with the other unsent texts. One the library still has,
 * or one already kept again, is only forgotten. A text held in this run (`heldNow`) is on its way and is left alone; a
 * text whose chat cannot be read now stays held for the next start.
 */
export async function keepHeldAgain(
  held: HeldTexts,
  heldNow: ReadonlySet<string>,
  chatOf: (text: HeldText) => Promise<ChatOfHeldText>,
): Promise<void> {
  for (const text of held.list()) {
    if (heldNow.has(text.id)) continue
    try {
      const chat = await chatOf(text)
      if (!(await chat.has(text.id)) && !(await chat.keptSince(text.text, text.atMs))) await chat.keep(text.text)
      held.drop(text.id)
    } catch {
      // Left held: the next start tries again.
    }
  }
}
