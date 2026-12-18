import { describe, expect, it } from '@jest/globals'

import {
  type ChatToSweep,
  membershipChanges,
  type RevokedCleanup,
  SWEEP_AFTER_MS,
  SWEEP_AGAIN_MS,
  SWEEP_SURE_MS,
  sweepRevoked,
  type SweepTools,
} from './revoked-devices'

// The order of the clean-up after a revoke. What the library does with it runs against a real messaging server in
// server/xmtp/e2e/revoked-devices.test.ts.

const AT = 1_000_000

interface FakeChat {
  /** The devices of a group; a one-to-one chat names none. */
  group?: Set<string>
  /** Whether the next plain message takes the revoked device out. */
  leaves?: boolean
  fails?: boolean
  gone?: boolean
}

function phone(chats: Record<string, FakeChat>, present: string[] | 'offline' = ['mine']) {
  const state = {
    list: { at: AT, chats: Object.keys(chats), devices: ['lost'] } as RevokedCleanup | null,
    sent: [] as string[],
    time: AT + SWEEP_AFTER_MS,
  }
  const changes = new Map<string, number>()
  const tools: SweepTools = {
    chats: async () => Object.keys(chats),
    memory: { read: () => state.list, write: (next) => void (state.list = next) },
    now: () => state.time,
    present: async () => {
      if (present === 'offline') throw new Error('offline')
      return new Set(present)
    },
    async withChat(id, work) {
      const chat = chats[id]
      if (!chat || chat.gone) return 'gone'
      const sweep: ChatToSweep = {
        changes: async () => changes.get(id) ?? 0,
        devices: async () => (chat.group ? new Set(chat.group) : null),
        silent: async () => {
          state.sent.push(id)
          if (!chat.leaves) return
          chat.group?.delete('lost')
          changes.set(id, (changes.get(id) ?? 0) + 1)
        },
        sync: async () => {
          if (chat.fails) throw new Error('no network')
        },
      }
      await work(sweep)
      return 'done'
    },
  }
  return { state, tools }
}

describe('after a revoke, the revoked device and each accepted chat', () => {
  it('waits until everyone can see the revoke, and does nothing with no list', async () => {
    const { state, tools } = phone({ a: { leaves: true } })
    state.time = AT + 1_000
    expect(await sweepRevoked(tools)).toBe(SWEEP_AFTER_MS - 1_000)
    expect(state.sent).toEqual([])
    state.list = null
    expect(await sweepRevoked(tools)).toBeNull()
  })

  it('takes a chat off the list once the change is in it: a chat by its log, a group by its devices', async () => {
    const { state, tools } = phone({ a: { leaves: true }, g: { group: new Set(['mine', 'lost']), leaves: true } })
    expect(await sweepRevoked(tools)).toBeNull()
    expect(state.sent.sort()).toEqual(['a', 'g'])
    expect(state.list).toBeNull()
  })

  it('sends nothing to a group without the device, and drops a chat that is gone or not accepted', async () => {
    const { state, tools } = phone({ g: { group: new Set(['mine']) }, old: { gone: true } })
    expect(await sweepRevoked(tools)).toBeNull()
    expect(state.sent).toEqual([])
    expect(state.list).toBeNull()
  })

  it('goes again after the window when a message changed nothing, and only then believes there is nothing', async () => {
    const { state, tools } = phone({ a: {} })
    expect(await sweepRevoked(tools)).toBe(SWEEP_SURE_MS - SWEEP_AFTER_MS)
    expect(state.list?.chats).toEqual(['a'])
    state.time = AT + SWEEP_SURE_MS
    expect(await sweepRevoked(tools)).toBeNull()
    expect(state.sent).toEqual(['a', 'a'])
    expect(state.list).toBeNull()
  })

  it('keeps a chat it could not reach, and the whole list without a network', async () => {
    const chats = { a: { leaves: true }, b: { fails: true } }
    const { state, tools } = phone(chats)
    state.time = AT + SWEEP_SURE_MS
    expect(await sweepRevoked(tools)).toBe(SWEEP_AGAIN_MS)
    expect(state.list?.chats).toEqual(['b'])
    const offline = phone(chats, 'offline')
    expect(await sweepRevoked(offline.tools)).toBe(SWEEP_AGAIN_MS)
    expect(offline.state.list?.chats).toEqual(['a', 'b'])
  })

  it('reads the list in a pass when it could not be read at the revoke, however often that fails', async () => {
    const { state, tools } = phone({ a: { leaves: true }, b: { leaves: true } })
    state.list = { at: AT, chats: null, devices: ['lost'] }
    let fails = 1
    const flaky = {
      ...tools,
      chats: async () => {
        if (fails-- > 0) throw new Error('the database is busy')
        return tools.chats()
      },
    }
    expect(await sweepRevoked(flaky)).toBe(SWEEP_AGAIN_MS)
    expect(state.list).toEqual({ at: AT, chats: null, devices: ['lost'] })
    expect(await sweepRevoked(flaky)).toBeNull()
    expect(state.sent.sort()).toEqual(['a', 'b'])
    expect(state.list).toBeNull()
  })

  it('never calls a group clean while it still names the device', async () => {
    const { state, tools } = phone({ g: { group: new Set(['mine', 'lost']) } })
    state.time = AT + 10 * SWEEP_SURE_MS
    expect(await sweepRevoked(tools)).toBeNull()
    expect(state.list?.chats).toEqual(['g'])
  })

  it('sends nothing while the clock is behind the revoke: the library would check nothing', async () => {
    const { state, tools } = phone({ a: { leaves: true } })
    state.time = AT - 3_600_000
    expect(await sweepRevoked(tools)).toBe(SWEEP_AGAIN_MS)
    expect(state.sent).toEqual([])
    expect(state.list?.chats).toEqual(['a'])
  })

  it('forgets a revoke that never happened, but not before the window has passed', async () => {
    const { state, tools } = phone({ a: { leaves: true } }, ['mine', 'lost'])
    expect(await sweepRevoked(tools)).toBe(SWEEP_SURE_MS - SWEEP_AFTER_MS)
    expect(state.list).not.toBeNull()
    state.time = AT + SWEEP_SURE_MS
    expect(await sweepRevoked(tools)).toBeNull()
    expect(state.sent).toEqual([])
    expect(state.list).toBeNull()
  })

  it('leaves the list of a newer revoke whole', async () => {
    const { state, tools } = phone({ a: { leaves: true } })
    const newer = { at: AT + SWEEP_AFTER_MS, chats: ['a'], devices: ['lost', 'second'] }
    const withChat = tools.withChat
    const wait = await sweepRevoked({
      ...tools,
      withChat: async (id, work) => {
        const answer = await withChat(id, work)
        state.list = newer
        return answer
      },
    })
    expect(wait).toBe(SWEEP_AFTER_MS)
    expect(state.list).toEqual(newer)
  })

  it('an old pass neither empties nor overwrites the list of a newer revoke', async () => {
    const newer = { at: AT + SWEEP_SURE_MS, chats: ['a', 'b'], devices: ['lost', 'second'] }
    // The older revoke never happened; a newer one comes while the network is asked.
    const first = phone({ a: { leaves: true } })
    first.state.time = AT + SWEEP_SURE_MS
    await sweepRevoked({
      ...first.tools,
      present: async () => {
        first.state.list = newer
        return new Set(['mine', 'lost'])
      },
    })
    expect(first.state.list).toEqual(newer)
    // The older list was not read yet; a newer revoke comes while it is.
    const second = phone({ a: { leaves: true } })
    second.state.list = { at: AT, chats: null, devices: ['lost'] }
    const wait = await sweepRevoked({
      ...second.tools,
      chats: async () => {
        second.state.list = newer
        return ['a']
      },
    })
    expect(wait).toBe(0)
    expect(second.state.list).toEqual(newer)
    expect(second.state.sent).toEqual([])
  })

  it('counts the membership changes in the log of a chat', () => {
    expect(membershipChanges('[]')).toBe(0)
    expect(membershipChanges('Some("UpdateGroupMembership"), Some("KeyUpdate"), Some("UpdateGroupMembership")')).toBe(2)
  })
})
