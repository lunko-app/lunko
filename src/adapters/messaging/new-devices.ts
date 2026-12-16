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
// yet, sends a read receipt. Neither shows anything in a chat. Without a network, or without an answer in time, the
// text goes as before.
//
// A group says which devices it holds, so its devices are compared with the network's. A one-to-one chat does not, so
// the phone remembers them (`ChatDevicesMemory`): the devices a check found held, and the ones a plain send brought
// in. A device the memory does not hold is brought in once, and then it does. Only the first check of a chat with
// nothing remembered goes by time: a device made after the chat's last sent message, less a day for a clock that is
// behind, may be missing. Each device is brought into a chat once in a run of the app at most, so a device that cannot
// join costs nothing more.
//
// Between the cancel and the keep the library has no copy of the text: the app holds it (`HeldTexts`), and the next
// start keeps it again if the app was stopped in between (`keepHeldAgain`), so it goes out with the other unsent texts.
//
// This file imports nothing: the messaging server's tests run it against a real node.

/** How long the check may hold a kept text back before it goes as it is. */
export const NEW_DEVICE_CHECK_MS = 3_000

/** How far a new device's clock may be behind the server's and its device still count as new. */
export const CLOCK_MARGIN_NS = 24n * 60n * 60n * 1_000_000_000n

/** A moment as the library gives it, in nanoseconds. */
export interface NanoMoment {
  readonly ns: bigint
}

/** An inbox's devices as the network knows them. */
export interface InboxDevices {
  readonly inboxId: string
  readonly installations: readonly { readonly id: string; readonly createdAt?: NanoMoment }[]
}

/**
 * What a chat says about the devices it holds: a group names them; a one-to-one chat only says when it last sent a
 * message, so a device made after that may be missing.
 */
export type HeldDevices = { readonly ids: ReadonlySet<string> } | { readonly lastSentNs: bigint }

/** A chat as the check sees it. */
export interface WatchedChat {
  readonly id: string
  /** The inboxes in the chat, this one included. */
  memberInboxIds(): Promise<readonly string[]>
  heldDevices(): Promise<HeldDevices>
  /** Keeps devices the chat holds for the next check: a one-to-one chat, where the library names none. */
  remember?(devices: readonly string[]): void
}

/** The devices the phone knows each one-to-one chat holds; kept with the account's other data on the phone. */
export interface ChatDevicesMemory {
  /** Null: nothing remembered for the chat yet. */
  read(chatId: string): ReadonlySet<string> | null
  add(chatId: string, devices: readonly string[]): void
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
  const devices = network.flatMap((inbox) => inbox?.installations ?? [])
  const missing = devices.filter((device) => {
    if (device.id === ownDevice) return false
    if ('ids' in held) return !held.ids.has(device.id)
    return device.createdAt !== undefined && device.createdAt.ns > held.lastSentNs - CLOCK_MARGIN_NS
  })
  return [...new Set(missing.map((device) => device.id))]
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

/**
 * A one-to-one chat's devices as the phone remembers them; with nothing remembered, its last sent message, or its
 * start: the library names no devices for it.
 */
export async function heldByDm(
  dm: {
    readonly id: string
    readonly createdAt: NanoMoment
    messages(options: {
      limit: number
      direction: 'descending'
      deliveryStatus: 'published'
    }): Promise<readonly { readonly sentAt: NanoMoment }[]>
  },
  memory?: ChatDevicesMemory,
): Promise<HeldDevices> {
  const remembered = memory?.read(dm.id)
  if (remembered) return { ids: remembered }
  const [last] = await dm.messages({ deliveryStatus: 'published', direction: 'descending', limit: 1 })
  return { lastSentNs: last?.sentAt.ns ?? dm.createdAt.ns }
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
  /** The devices to bring in before a kept text goes; none: it goes as it is. Never throws, never waits past the limit. */
  find(chat: WatchedChat): Promise<string[]>
  /** A plain send went out after these were found: the chat holds them now, and they are not looked for again. */
  broughtIn(chat: WatchedChat, devices: readonly string[]): void
}

export function newDeviceCheck(
  devicesOf: (inboxIds: readonly string[]) => Promise<readonly (InboxDevices | undefined)[]>,
  ownDevice: string,
  limitMs: number = NEW_DEVICE_CHECK_MS,
): NewDeviceCheck {
  const brought = new Set<string>()
  const key = (chat: WatchedChat, device: string) => `${chat.id} ${device}`
  return {
    async find(chat) {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<string[]>((resolve) => {
        timer = setTimeout(() => resolve([]), limitMs)
      })
      const look = (async () => {
        const [network, held] = await Promise.all([chat.memberInboxIds().then(devicesOf), chat.heldDevices()])
        const missing = devicesNotHeld(network, held, ownDevice)
        chat.remember?.(devicesOfMembers(network, ownDevice).filter((device) => !missing.includes(device)))
        return missing.filter((device) => !brought.has(key(chat, device)))
      })().catch(() => [])
      try {
        return await Promise.race([look, late])
      } finally {
        clearTimeout(timer)
      }
    },
    broughtIn(chat, devices) {
      for (const device of devices) brought.add(key(chat, device))
      chat.remember?.(devices)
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
 * Hands a kept text to the server, after the devices the chat may not hold yet (see the top of this file). Resolves
 * with the id the text went out under. A text kept again gets a new id: `keptAgain` hears it at once, even when the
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
