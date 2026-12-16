import { describe, expect, it } from '@jest/globals'

import {
  cancelKept,
  type ChatWithKeptText,
  CLOCK_MARGIN_NS,
  devicesNotHeld,
  type ChatDevicesMemory,
  type ChatOfHeldText,
  heldByDm,
  heldByGroup,
  type HeldText,
  type HeldTexts,
  type InboxDevices,
  keepHeldAgain,
  newDeviceCheck,
  publishKept,
} from './new-devices'

const HOUR_NS = 3_600n * 1_000_000_000n

const inbox = (inboxId: string, ...devices: [string, bigint?][]): InboxDevices => ({
  inboxId,
  installations: devices.map(([id, ns]) => (ns === undefined ? { id } : { createdAt: { ns }, id })),
})

describe('the devices a chat may not hold yet', () => {
  it('in a group: every device of a member the group does not name, never this phone', () => {
    const network = [inbox('me', ['this-phone'], ['my-laptop']), inbox('marta', ['m1'], ['m2']), undefined]
    const held = { ids: new Set(['this-phone', 'm1']) }

    expect(devicesNotHeld(network, held, 'this-phone')).toEqual(['my-laptop', 'm2'])
    expect(devicesNotHeld(network, { ids: new Set(['my-laptop', 'm1', 'm2']) }, 'this-phone')).toEqual([])
  })

  it('in a group, a device counts by name alone, however old it is', () => {
    const network = [inbox('marta', ['m1', 1n])]
    expect(devicesNotHeld(network, { ids: new Set() }, 'this-phone')).toEqual(['m1'])
  })

  it('in a one-to-one chat: a device made after the last sent message, less a day for a clock that is behind', () => {
    const last = 1_000n * HOUR_NS
    const network = [
      inbox(
        'marta',
        ['after', last + 1n],
        ['an hour before', last - HOUR_NS],
        ['two days before', last - 48n * HOUR_NS],
      ),
      inbox('me', ['this-phone', last + 5n]),
    ]

    expect(devicesNotHeld(network, { lastSentNs: last }, 'this-phone')).toEqual(['after', 'an hour before'])
    expect(devicesNotHeld([inbox('marta', ['edge', last - CLOCK_MARGIN_NS])], { lastSentNs: last }, 'x')).toEqual([])
  })

  it('in a one-to-one chat, a device the network gives no time for is not taken for new', () => {
    expect(devicesNotHeld([inbox('marta', ['no time'])], { lastSentNs: 0n }, 'x')).toEqual([])
  })

  it('names each device once', () => {
    expect(devicesNotHeld([inbox('marta', ['m1']), inbox('marta', ['m1'])], { ids: new Set() }, 'x')).toEqual(['m1'])
  })
})

describe('what a chat says about its devices', () => {
  it('a group names the devices it holds', async () => {
    const group = {
      membershipCapabilities: async () => ({
        members: [{ installations: [{ installationId: 'a' }, { installationId: 'b' }] }, { installations: [] }],
      }),
    }
    expect(await heldByGroup(group)).toEqual({ ids: new Set(['a', 'b']) })
  })

  it('a one-to-one chat gives the time of its last sent message, or of its start', async () => {
    const asked: unknown[] = []
    const dm = (sent: bigint[]) => ({
      createdAt: { ns: 7n },
      id: 'chat-1',
      messages: async (options: unknown) => {
        asked.push(options)
        return sent.map((ns) => ({ sentAt: { ns } }))
      },
    })

    expect(await heldByDm(dm([42n]))).toEqual({ lastSentNs: 42n })
    expect(await heldByDm(dm([]))).toEqual({ lastSentNs: 7n })
    expect(asked[0]).toEqual({ deliveryStatus: 'published', direction: 'descending', limit: 1 })
  })

  it('a one-to-one chat the phone remembers gives the devices remembered for it, and no time', async () => {
    const asked: unknown[] = []
    const dm = {
      createdAt: { ns: 7n },
      id: 'chat-1',
      messages: async (options: unknown) => (asked.push(options), [{ sentAt: { ns: 42n } }]),
    }
    const memory = memoryOf({ 'chat-1': ['m1'] })

    expect(await heldByDm(dm, memory)).toEqual({ ids: new Set(['m1']) })
    expect(asked).toEqual([])
    expect(await heldByDm({ ...dm, id: 'chat-2' }, memory)).toEqual({ lastSentNs: 42n })
  })
})

/** A memory of chats' devices, as the phone keeps it. */
function memoryOf(start: Record<string, string[]> = {}): ChatDevicesMemory & { added: string[] } {
  const known = new Map(Object.entries(start).map(([chat, ids]) => [chat, new Set(ids)]))
  const added: string[] = []
  return {
    add(chatId, devices) {
      added.push(`${chatId}: ${devices.join(' ')}`)
      known.set(chatId, new Set([...(known.get(chatId) ?? []), ...devices]))
    },
    added,
    read: (chatId) => known.get(chatId) ?? null,
  }
}

describe('cancelling a kept text', () => {
  it('cancels one the server does not have', async () => {
    const deleted: string[] = []
    const chat = { deleteMessage: async (id: string) => (deleted.push(id), id) }

    expect(await cancelKept(chat, 'kept', async () => false)).toBe(true)
    expect(deleted).toEqual(['kept'])
  })

  it('never deletes one the server has: that would take it back from everyone', async () => {
    const deleted: string[] = []
    const chat = { deleteMessage: async (id: string) => (deleted.push(id), 'deletion') }

    expect(await cancelKept(chat, 'sent', async () => true)).toBe(false)
    expect(deleted).toEqual([])
  })
})

/** A fake chat whose calls are written down in order. */
function fakeChat(options: {
  held: string[]
  sent?: boolean
  introduceFails?: boolean
  keepFails?: boolean
  id?: string
}) {
  const calls: string[] = []
  const remembered: string[] = []
  let kept = 0
  const chat: ChatWithKeptText = {
    cancel: async (id) => {
      calls.push(`cancel ${id}`)
      return !options.sent
    },
    heldDevices: async () => ({ ids: new Set(options.held) }),
    hold: (id, text) => calls.push(`hold ${id} ${text}`),
    id: options.id ?? 'chat-1',
    introduce: async () => {
      calls.push('introduce')
      if (options.introduceFails) throw new Error('no network')
    },
    keep: async (text) => {
      kept += 1
      calls.push(`keep ${text}`)
      if (options.keepFails) throw new Error('the phone is full')
      return `again-${kept}`
    },
    release: (id) => calls.push(`release ${id}`),
    remember: (devices) => remembered.push(devices.join(' ')),
    memberInboxIds: async () => ['me', 'marta'],
    publish: async (id) => {
      calls.push(`publish ${id}`)
    },
  }
  return { calls, chat, remembered }
}

const network = async () => [inbox('me', ['this-phone']), inbox('marta', ['m1'], ['m2'])]

describe('looking for the devices before a kept text goes', () => {
  it('finds the devices the chat does not hold, and forgets each once it is brought in, in that chat only', async () => {
    const check = newDeviceCheck(network, 'this-phone')
    const { chat } = fakeChat({ held: ['this-phone', 'm1'] })
    const other = fakeChat({ held: ['this-phone', 'm1'], id: 'chat-2' }).chat

    expect(await check.find(chat)).toEqual(['m2'])
    check.broughtIn(chat, ['m2'])
    expect(await check.find(chat)).toEqual([])
    expect(await check.find(other)).toEqual(['m2'])
  })

  it('asks the network about every inbox of the chat', async () => {
    const asked: string[][] = []
    const check = newDeviceCheck(async (ids) => (asked.push([...ids]), []), 'this-phone')
    await check.find(fakeChat({ held: [] }).chat)
    expect(asked).toEqual([['me', 'marta']])
  })

  it('finds nothing without a network: the text goes as it is', async () => {
    const check = newDeviceCheck(async () => Promise.reject(new Error('offline')), 'this-phone')
    expect(await check.find(fakeChat({ held: [] }).chat)).toEqual([])
  })

  it('finds nothing when the network does not answer in time', async () => {
    const check = newDeviceCheck(() => new Promise(() => undefined), 'this-phone', 30)
    const started = Date.now()
    const { chat, remembered } = fakeChat({ held: [] })
    expect(await check.find(chat)).toEqual([])
    expect(Date.now() - started).toBeLessThan(1_000)
    expect(remembered).toEqual([])
  })

  it('remembers the devices the chat holds, never this phone, and the ones brought in', async () => {
    const check = newDeviceCheck(network, 'this-phone')
    const { chat, remembered } = fakeChat({ held: ['this-phone', 'm1'] })

    expect(await check.find(chat)).toEqual(['m2'])
    expect(remembered).toEqual(['m1'])
    check.broughtIn(chat, ['m2'])
    expect(remembered).toEqual(['m1', 'm2'])
  })

  it('remembers nothing without a network', async () => {
    const check = newDeviceCheck(async () => Promise.reject(new Error('offline')), 'this-phone')
    const { chat, remembered } = fakeChat({ held: [] })
    await check.find(chat)
    expect(remembered).toEqual([])
  })

  it('a one-to-one chat goes by time once, then by what the phone remembers', async () => {
    const last = 1_000n * HOUR_NS
    let devices = [inbox('me', ['this-phone']), inbox('marta', ['old', last - 48n * HOUR_NS])]
    const check = newDeviceCheck(async () => devices, 'this-phone')
    const memory = memoryOf()
    const dm = {
      createdAt: { ns: 1n },
      id: 'chat-1',
      messages: async () => [{ sentAt: { ns: last } }],
    }
    const chat = {
      heldDevices: () => heldByDm(dm, memory),
      id: 'chat-1',
      memberInboxIds: async () => ['me', 'marta'],
      remember: (ids: readonly string[]) => memory.add('chat-1', ids),
    }

    // The first check: a device two days older than the last message counts as held, and is remembered.
    expect(await check.find(chat)).toEqual([])
    expect(memory.added).toEqual(['chat-1: old'])
    // A device the network shows later is missing whatever its time says: the memory does not hold it.
    devices = [...devices, inbox('marta', ['older still', last - 96n * HOUR_NS])]
    expect(await check.find(chat)).toEqual(['older still'])
  })
})

describe('sending a kept text', () => {
  it('sends it as it is when the chat holds every device', async () => {
    const { calls, chat } = fakeChat({ held: ['this-phone', 'm1', 'm2'] })
    const heard: string[] = []

    expect(await publishKept(chat, newDeviceCheck(network, 'this-phone'), 'kept', 'hi', (id) => heard.push(id))).toBe(
      'kept',
    )
    expect(calls).toEqual(['publish kept'])
    expect(heard).toEqual([])
  })

  it('before a new device: cancels it, sends one message the plain way, keeps it again and sends it', async () => {
    const { calls, chat } = fakeChat({ held: ['this-phone', 'm1'] })
    const check = newDeviceCheck(network, 'this-phone')
    const heard: string[] = []

    expect(await publishKept(chat, check, 'kept', 'hi', (id) => heard.push(id))).toBe('again-1')
    expect(calls).toEqual(['hold kept hi', 'cancel kept', 'introduce', 'keep hi', 'release kept', 'publish again-1'])
    expect(heard).toEqual(['again-1'])
    expect(await check.find(chat)).toEqual([])
  })

  it('leaves a text a sync sent meanwhile as it went', async () => {
    const { calls, chat } = fakeChat({ held: ['this-phone'], sent: true })

    expect(await publishKept(chat, newDeviceCheck(network, 'this-phone'), 'kept', 'hi')).toBe('kept')
    expect(calls).toEqual(['hold kept hi', 'cancel kept', 'release kept'])
  })

  it('keeps the text again when the plain message fails, says its new id, and looks for the devices next time', async () => {
    const { calls, chat } = fakeChat({ held: ['this-phone', 'm1'], introduceFails: true })
    const check = newDeviceCheck(network, 'this-phone')
    const heard: string[] = []

    await expect(publishKept(chat, check, 'kept', 'hi', (id) => heard.push(id))).rejects.toThrow('no network')
    expect(calls).toEqual(['hold kept hi', 'cancel kept', 'introduce', 'keep hi', 'release kept'])
    expect(heard).toEqual(['again-1'])
    expect(await check.find(chat)).toEqual(['m2'])
  })

  it('still holds the text when keeping it again fails: the next start keeps it', async () => {
    const { calls, chat } = fakeChat({ held: ['this-phone', 'm1'], keepFails: true })

    await expect(publishKept(chat, newDeviceCheck(network, 'this-phone'), 'kept', 'hi')).rejects.toThrow('full')
    expect(calls).toEqual(['hold kept hi', 'cancel kept', 'introduce', 'keep hi'])
  })
})

/** Held texts as the phone keeps them. */
function heldOf(...texts: HeldText[]): HeldTexts & { left: () => string[] } {
  let list = [...texts]
  return {
    drop: (id) => void (list = list.filter((text) => text.id !== id)),
    left: () => list.map((text) => text.id),
    list: () => list,
    put: (text) => void (list = [...list, text]),
  }
}

const held = (id: string, text = 'hi', atMs = 1_000): HeldText => ({ atMs, id, peerInboxId: 'marta', text })

/** A chat after a start: which ids the library has, which texts of mine it holds since when, and what is kept. */
function chatAfterStart(has: string[], mine: { text: string; atMs: number }[] = [], fails = false) {
  const kept: string[] = []
  const chat: ChatOfHeldText = {
    has: async (id) => {
      if (fails) throw new Error('no database')
      return has.includes(id)
    },
    keep: async (text) => (kept.push(text), `again-${kept.length}`),
    keptSince: async (text, atMs) => mine.some((item) => item.text === text && item.atMs >= atMs),
  }
  return { chat, kept }
}

describe('after a start, a text the app held when it was stopped', () => {
  it('is kept again when the library has no copy of it, and forgotten', async () => {
    const texts = heldOf(held('kept', 'hi', 1_000))
    const { chat, kept } = chatAfterStart([], [{ atMs: 500, text: 'hi' }])

    await keepHeldAgain(texts, new Set(), async () => chat)
    expect(kept).toEqual(['hi'])
    expect(texts.left()).toEqual([])
  })

  it('is only forgotten when the cancel never happened: the library still sends it', async () => {
    const texts = heldOf(held('kept'))
    const { chat, kept } = chatAfterStart(['kept'])

    await keepHeldAgain(texts, new Set(), async () => chat)
    expect(kept).toEqual([])
    expect(texts.left()).toEqual([])
  })

  it('is only forgotten when it was kept again before the app stopped', async () => {
    const texts = heldOf(held('kept', 'hi', 1_000))
    const { chat, kept } = chatAfterStart([], [{ atMs: 1_000, text: 'hi' }])

    await keepHeldAgain(texts, new Set(), async () => chat)
    expect(kept).toEqual([])
    expect(texts.left()).toEqual([])
  })

  it('is left alone while its send of this run is on its way', async () => {
    const texts = heldOf(held('kept'))
    const { chat, kept } = chatAfterStart([])

    await keepHeldAgain(texts, new Set(['kept']), async () => chat)
    expect(kept).toEqual([])
    expect(texts.left()).toEqual(['kept'])
  })

  it('stays held when its chat cannot be read now, and the others go on', async () => {
    const texts = heldOf(held('a'), held('b', 'two'))
    const broken = chatAfterStart([], [], true)
    const fine = chatAfterStart([])

    await keepHeldAgain(texts, new Set(), async (text) => (text.id === 'a' ? broken.chat : fine.chat))
    expect(texts.left()).toEqual(['a'])
    expect(fine.kept).toEqual(['two'])
  })
})
