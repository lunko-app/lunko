// A revoked device leaves the inbox at once, but each chat holds it until someone's app writes the change into that
// chat. Other people's apps do it when they write, and only when they look again: one whose clock was set back does
// not for that long, and a text kept on the phone goes out before the change. So the phone that revoked a device takes
// it out of every accepted chat itself, with one silent message sent the plain way: the messaging library then checks
// the chat's devices first and writes the change before the message.
//
// - Started `SWEEP_AFTER_MS` after the revoke: the server shows a revoke to everyone within about 3 s, and the library
//   looks again only at a chat it checked more than 5 s ago.
// - A chat leaves the list when the change is in it: a group names its devices; a one-to-one chat shows a membership
//   change this phone wrote. A one-to-one chat the revoked device never was in has nothing to change: it leaves the
//   list when a message sent after the window W made no change. A phone whose clock is behind the revoke waits: the
//   library checks nothing then.
// - The list is kept with the account's data and survives a restart of the app.
// - Limits, where the device may still get a chat's next text: the app that revoked was closed at once (it goes on at
//   its next start); the account came back on a new phone that is in no chat yet; a clock set back since the last look,
//   the other person's or this phone's (a chat then may even leave the list as clean); a device linked and revoked
//   between two texts of a chat; a request the person has not accepted, since writing to it accepts it (the first reply
//   there brings the change along, new-devices.ts); a chat with a blocked person.
// - What bounds them is the life of a pass to the messaging server, 10 minutes: Lunko Edge gives a revoked key no other,
//   and the app stops its reader at that refusal (messaging-token.ts). The server itself does not end an open reader
//   when its pass runs out: an app from before this file, kept open, still gets one text after that.
//
// This file imports nothing: the messaging server's tests run it against a real node.

/** When the first pass starts after a revoke. */
export const SWEEP_AFTER_MS = 6_000
/** W, the window the app promises: from then on a check that changed nothing means there is nothing to change. */
export const SWEEP_SURE_MS = 15_000
/** A pass that could not reach some chats runs again. */
export const SWEEP_AGAIN_MS = 60_000
/** Chats worked on at once: more would hold up what the person writes in that moment. */
const SWEEP_AT_ONCE = 4

export interface RevokedCleanup {
  /** When the devices were revoked, ms. It names the revoke: a newer one replaces the list. */
  readonly at: number
  /** The inbox's other devices just before: the ones no longer in the inbox are revoked. */
  readonly devices: readonly string[]
  /** The accepted chats that may still hold one; null: the list could not be read yet, a pass reads it. */
  readonly chats: readonly string[] | null
}

/** The list as the phone keeps it, with the account's other data. */
export interface RevokedCleanupMemory {
  read(): RevokedCleanup | null
  write(cleanup: RevokedCleanup | null): void
}

/** A chat as a pass needs it. */
export interface ChatToSweep {
  /** The devices the chat holds; null where the library does not name them (a one-to-one chat). */
  devices(): Promise<ReadonlySet<string> | null>
  /** How many membership changes the phone knows in this chat. */
  changes(): Promise<number>
  sync(): Promise<unknown>
  /** One message nothing shows, sent the plain way. */
  silent(): Promise<unknown>
}

/** How many membership changes the library's log of a chat names. */
export function membershipChanges(localCommitLog: string): number {
  return localCommitLog.match(/UpdateGroupMembership/g)?.length ?? 0
}

/** Whether the revoked devices are out of the chat now. Throws when the chat could not be reached. */
export async function sweepChat(chat: ChatToSweep, gone: ReadonlySet<string>, sure: boolean): Promise<boolean> {
  const holds = (devices: ReadonlySet<string>) => [...devices].some((device) => gone.has(device))
  await chat.sync()
  const devices = await chat.devices()
  if (devices && !holds(devices)) return true
  const before = await chat.changes()
  await chat.silent()
  await chat.sync()
  if (devices) {
    const now = await chat.devices()
    return now !== null && !holds(now)
  }
  return (await chat.changes()) > before || sure
}

export interface SweepTools {
  readonly memory: RevokedCleanupMemory
  /** The devices in the inbox now, from the network. */
  present(): Promise<ReadonlySet<string>>
  /** Every accepted chat, read when the list could not be read at the revoke. */
  chats(): Promise<readonly string[]>
  /** The chat with this id; null when it is gone or no longer accepted. `work` runs alone among its writes. */
  withChat(id: string, work: (chat: ChatToSweep) => Promise<void>): Promise<'gone' | 'done'>
  now?(): number
}

/**
 * One pass over the list. Resolves with the time to wait before the next one, or null when there is nothing left to do
 * in this run: the list is empty, or the chats left need another start.
 */
export async function sweepRevoked(tools: SweepTools): Promise<number | null> {
  const now = tools.now ?? Date.now
  const { memory } = tools
  const cleanup = memory.read()
  if (!cleanup) return null
  if (cleanup.chats?.length === 0) {
    memory.write(null)
    return null
  }
  const age = now() - cleanup.at
  // The clock is behind the revoke: the library would check nothing.
  if (age < 0) return Math.min(SWEEP_AGAIN_MS, SWEEP_AFTER_MS - age)
  if (age < SWEEP_AFTER_MS) return SWEEP_AFTER_MS - age
  const sure = age >= SWEEP_SURE_MS
  let present: ReadonlySet<string>
  try {
    present = await tools.present()
  } catch {
    return SWEEP_AGAIN_MS
  }
  const gone = new Set(cleanup.devices.filter((device) => !present.has(device)))
  if (gone.size === 0) {
    // The network may show the revoke a moment later.
    if (!sure) return SWEEP_SURE_MS - age
    // The revoke did not happen (it failed or was stopped): nothing to clean up.
    if (memory.read()?.at === cleanup.at) memory.write(null)
    return null
  }
  let chats = cleanup.chats
  if (!chats) {
    try {
      chats = await tools.chats()
    } catch {
      return SWEEP_AGAIN_MS
    }
    // A newer revoke may have come meanwhile, with its own list.
    if (memory.read()?.at !== cleanup.at) return 0
    memory.write(chats.length > 0 ? { ...cleanup, chats } : null)
  }
  const left = [...chats]
  let unreached = false
  const drop = (id: string) => {
    const current = memory.read()
    // A newer revoke has its own list, with every chat in it.
    if (current?.at !== cleanup.at) return
    const rest = (current.chats ?? []).filter((chat) => chat !== id)
    memory.write(rest.length > 0 ? { ...current, chats: rest } : null)
  }
  const worker = async () => {
    for (let id = left.shift(); id !== undefined; id = left.shift()) {
      const chatId = id
      try {
        let clean = false
        const answer = await tools.withChat(chatId, async (chat) => {
          clean = await sweepChat(chat, gone, sure)
        })
        if (answer === 'gone' || clean) drop(chatId)
      } catch {
        unreached = true
      }
    }
  }
  await Promise.all(Array.from({ length: SWEEP_AT_ONCE }, worker))
  const after = memory.read()
  if (!after) return null
  if (after.at !== cleanup.at) return Math.max(0, SWEEP_AFTER_MS - (now() - after.at))
  if (!sure) return Math.max(0, SWEEP_SURE_MS - (now() - cleanup.at))
  return unreached ? SWEEP_AGAIN_MS : null
}
