// Mia's watch over Lunko Edge (edge-watch.ts): when it is on, what counts as a change, what the chat is
// told and that nothing told is lost or repeated across a failed send or a restart.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

import {
  applyVerdicts,
  CONFIRM_AFTER_MS,
  createEdgeWatch,
  EDGE_WATCH_EVERY_MS,
  edgeWatchFromEnv,
  freshState,
  owedMessage,
  readState,
  RETRY_PAUSE_MS,
  SETTLE_MS,
  startEdgeWatch,
  WATCHER_STALE_MINUTES,
  type EdgeWatchSettings,
} from '../edge-watch.ts'

const TOKEN = `123456789:${'A'.repeat(35)}`
const CHAT = '-1001234567890'
const EDGE = 'https://edge.example'
const dirs: string[] = []
after(() => dirs.forEach((dir) => rmSync(dir, { force: true, recursive: true })))
const dataDir = () => {
  const dir = mkdtempSync(join(tmpdir(), 'edge-watch-'))
  dirs.push(dir)
  return dir
}

describe('the settings', () => {
  it('are off without both secrets, and name the missing one', () => {
    assert.deepEqual(edgeWatchFromEnv({}, '/data', EDGE), { off: 'no Telegram chat set for it', settings: null })
    assert.equal(
      edgeWatchFromEnv({ EDGE_WATCH_TELEGRAM_TOKEN: TOKEN }, '/data', EDGE).off,
      'EDGE_WATCH_TELEGRAM_CHAT is missing',
    )
    assert.equal(
      edgeWatchFromEnv({ EDGE_WATCH_TELEGRAM_CHAT: CHAT }, '/data', EDGE).off,
      'EDGE_WATCH_TELEGRAM_TOKEN is missing',
    )
  })

  it('refuse a value that cannot be a bot token or a chat, and never repeat it', () => {
    const bad = edgeWatchFromEnv(
      { EDGE_WATCH_TELEGRAM_CHAT: CHAT, EDGE_WATCH_TELEGRAM_TOKEN: 'secret-ish' },
      '/data',
      EDGE,
    )
    assert.equal(bad.off, 'EDGE_WATCH_TELEGRAM_TOKEN is not a bot token')
    assert.ok(!JSON.stringify(bad).includes('secret-ish'))
    const chat = edgeWatchFromEnv(
      { EDGE_WATCH_TELEGRAM_CHAT: 'owner', EDGE_WATCH_TELEGRAM_TOKEN: TOKEN },
      '/data',
      EDGE,
    )
    assert.equal(chat.off, 'EDGE_WATCH_TELEGRAM_CHAT is not a chat id')
    const plain = edgeWatchFromEnv(
      {
        EDGE_WATCH_TELEGRAM_CHAT: CHAT,
        EDGE_WATCH_TELEGRAM_TOKEN: TOKEN,
        EDGE_WATCH_URL: 'http://edge.example/health',
      },
      '/data',
      EDGE,
    )
    assert.equal(plain.off, 'EDGE_WATCH_URL must be https')
  })

  it("read Edge's /health beside EDGE_URL and keep the state on her volume", () => {
    const { off, settings } = edgeWatchFromEnv(
      { EDGE_WATCH_TELEGRAM_CHAT: ` ${CHAT} `, EDGE_WATCH_TELEGRAM_TOKEN: `${TOKEN}\n` },
      '/data',
      EDGE,
    )
    assert.equal(off, null)
    assert.equal(settings?.healthUrl, 'https://edge.example/health')
    assert.equal(settings?.chat, CHAT)
    assert.equal(settings?.token, TOKEN)
    assert.equal(settings?.statePath, join('/data', 'edge-watch.json'))
  })
})

describe('a change', () => {
  const T = Date.parse('2026-12-14T09:00:00Z')
  const round = (n: number) => T + n * EDGE_WATCH_EVERY_MS

  it('counts once two rounds in a row agree', () => {
    let state = freshState()
    state = applyVerdicts(state, 'down', null, round(0))
    assert.equal(state.seen.edge, 'up', 'one round is not enough')
    state = applyVerdicts(state, 'up', 'running', round(1))
    assert.deepEqual([state.seen.edge, state.next], ['up', {}], 'a round that disagrees forgets it')
    state = applyVerdicts(applyVerdicts(state, 'down', null, round(2)), 'down', null, round(3))
    assert.equal(state.seen.edge, 'down')
  })

  it('counts a round that agrees only some minutes after the first, so starts in quick succession wait', () => {
    let state = applyVerdicts(freshState(), 'down', null, T)
    state = applyVerdicts(state, 'down', null, T + 30_000)
    state = applyVerdicts(state, 'down', null, T + CONFIRM_AFTER_MS - 1)
    assert.deepEqual([state.seen.edge, state.next, state.nextAt], ['up', { edge: 'down' }, { edge: T }])
    assert.equal(applyVerdicts(state, 'down', null, T + CONFIRM_AFTER_MS).seen.edge, 'down')
    // A break shorter than that: the start after it finds Edge up, and the verdict is forgotten.
    const back = applyVerdicts(state, 'up', 'running', T + 60_000)
    assert.deepEqual([back.seen.edge, back.next, back.nextAt], ['up', {}, {}])
    assert.ok(
      CONFIRM_AFTER_MS < EDGE_WATCH_EVERY_MS - 45_000,
      'a running watch never waits: its rounds are 5 min apart',
    )
  })

  it("reads Edge's watcher only while Edge answers, and keeps a pending verdict through an unread round", () => {
    let state = applyVerdicts(freshState(), 'up', 'silent', round(0))
    state = applyVerdicts(state, 'up', null, round(1))
    assert.deepEqual([state.next.watcher, state.nextAt.watcher], ['silent', round(0)])
    state = applyVerdicts(state, 'up', 'silent', round(2))
    assert.equal(state.seen.watcher, 'silent')
    const down = applyVerdicts(applyVerdicts(freshState(), 'down', null, round(0)), 'down', 'silent', round(1))
    assert.equal(down.seen.watcher, 'running', 'Edge down says it all')
  })

  it('agrees at once with a pending verdict saved without its time, as before', () => {
    const dir = dataDir()
    const path = join(dir, 'edge-watch.json')
    const old = {
      next: { edge: 'down' },
      seen: { edge: 'up', watcher: 'running' },
      started: true,
      told: { edge: 'up', watcher: 'running' },
    }
    writeFileSync(path, JSON.stringify(old))
    const saved = readState(path)
    assert.deepEqual([saved.nextAt, saved.unsure], [{ edge: 0 }, null])
    assert.equal(applyVerdicts(saved, 'down', null, T).seen.edge, 'down')
  })
})

describe('the message', () => {
  it('starts with the line that she watches, once, then tells each change, Edge first', () => {
    const first = owedMessage(freshState())
    assert.match(first.text ?? '', /^Mia стежить за Lunko Edge/)
    assert.deepEqual(first.owed, [])
    const state = { ...freshState(), seen: { edge: 'up', watcher: 'silent' }, started: true } as const
    const told = owedMessage(state)
    assert.deepEqual(told.owed, ['watcher'])
    assert.match(told.text ?? '', /^🟠 Сторож Lunko Edge мовчить/)
    assert.equal(owedMessage({ ...freshState(), started: true }).text, null)
    const turning = { ...state, next: { watcher: 'running' } } as const
    assert.equal(owedMessage(turning).text, null, 'waits while the last round saw it turning back')
  })

  it("says nothing of Edge's watcher while Edge is down", () => {
    const state = { ...freshState(), seen: { edge: 'down', watcher: 'silent' }, started: true } as const
    assert.deepEqual(owedMessage(state).owed, ['edge'])
    assert.match(owedMessage(state).text ?? '', /^🔴 Lunko Edge не відповідає/)
  })
})

/** A fake Edge and Telegram behind one fetch, with a clock that only the test moves. */
function rig(dir: string) {
  const world = {
    dir,
    clock: Date.parse('2026-12-14T09:00:00Z'),
    edge: 'ok' as 'ok' | 'down' | 'hang',
    checkedAt: '2026-12-14T08:55:00Z' as string | null,
    upstream: 200,
    telegram: 'ok' as 'ok' | 'refuse' | 'cut',
    sent: [] as string[],
    tries: 0,
    sleeps: [] as number[],
    logs: [] as string[],
    onSleep: null as (() => void) | null,
  }
  const fetchFake = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    if (url.startsWith('https://api.telegram.org/')) {
      assert.ok(url.endsWith('/sendMessage'))
      const body = JSON.parse(String(init?.body)) as { chat_id: string; text: string }
      assert.equal(body.chat_id, CHAT)
      if (world.telegram === 'cut') throw new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } })
      if (world.telegram === 'refuse') return Response.json({ ok: false }, { status: 403 })
      world.sent.push(body.text)
      return Response.json({ ok: true, result: { message_id: world.sent.length } })
    }
    if (url === `${EDGE}/health`) {
      world.tries += 1
      if (world.edge === 'hang') throw Object.assign(new Error('timeout'), { name: 'TimeoutError' })
      return world.edge === 'ok'
        ? Response.json({ status: 'ok', version: '0.3.14' })
        : new Response('bad gateway', { status: 502 })
    }
    if (url === `${EDGE}/health/upstream`) {
      if (world.upstream !== 200) return new Response('', { status: world.upstream })
      return Response.json({ checkedAt: world.checkedAt, status: world.checkedAt ? 'ok' : 'unknown' })
    }
    throw new Error(`unexpected ${url}`)
  }) as typeof fetch
  const settings: EdgeWatchSettings = {
    chat: CHAT,
    healthUrl: `${EDGE}/health`,
    statePath: join(dir, 'edge-watch.json'),
    telegramBase: 'https://api.telegram.org',
    token: TOKEN,
  }
  const deps = {
    fetch: fetchFake,
    now: () => world.clock,
    sleep: async (ms: number) => {
      world.sleeps.push(ms)
      world.onSleep?.()
    },
  }
  const log = (line: string) => world.logs.push(line)
  /**
   * Her watch as it runs: each round comes EDGE_WATCH_EVERY_MS after the one before, and Edge's watcher,
   * once it ran, keeps running in step.
   */
  const make = () => {
    const watch = createEdgeWatch(settings, { ...deps, log })
    return {
      ...watch,
      round: () => {
        world.clock += EDGE_WATCH_EVERY_MS
        if (world.checkedAt !== null) {
          world.checkedAt = new Date(Date.parse(world.checkedAt) + EDGE_WATCH_EVERY_MS).toISOString()
        }
        return watch.round()
      },
    }
  }
  /** Her process starting: the watch as mia.ts starts it, with its timer stopped right after. */
  const start = () => {
    const running = startEdgeWatch(settings, log, deps)
    running.stop()
    return running
  }
  return { make, settings, start, world }
}

describe('a round', () => {
  it('tells the start once, then a down Edge after two rounds, and its return after two more', async () => {
    const { make, world } = rig(dataDir())
    const watch = make()
    assert.equal((await watch.round()).delivery, 'sent')
    assert.equal(world.sent.length, 1)
    assert.equal((await watch.round()).delivery, null, 'nothing new: nothing sent')

    world.edge = 'down'
    const once = await watch.round()
    assert.deepEqual([once.edge, once.delivery], ['down', null])
    assert.deepEqual(world.sleeps, [RETRY_PAUSE_MS], 'a second try before it counts as down')
    const twice = await watch.round()
    assert.deepEqual([twice.told, twice.delivery], [['edge'], 'sent'])
    assert.match(world.sent.at(-1) ?? '', /^🔴 Lunko Edge не відповідає/)
    await watch.round()
    assert.equal(world.sent.length, 2, 'told once')

    world.edge = 'ok'
    await watch.round()
    await watch.round()
    assert.equal(world.sent.at(-1), '🟢 Lunko Edge знову відповідає.')
    assert.equal(world.sent.length, 3)
    assert.ok(
      world.logs.every((line) => !line.includes(TOKEN)),
      'the token is never logged',
    )
  })

  it('counts an Edge that answers on the second try as up', async () => {
    const { make, world } = rig(dataDir())
    const watch = make()
    await watch.round()
    world.tries = 0
    world.edge = 'down'
    world.onSleep = () => {
      world.edge = 'ok'
    }
    const report = await watch.round()
    assert.deepEqual([report.edge, world.tries], ['up', 2])
    assert.deepEqual(readState(join(world.dir, 'edge-watch.json')).next, {}, 'nothing pending')
  })

  it("tells when Edge's watcher stops running or its state is unknown, and when it is back", async () => {
    const { make, world } = rig(dataDir())
    const watch = make()
    await watch.round()
    world.clock += (WATCHER_STALE_MINUTES + 1) * 60_000
    await watch.round()
    await watch.round()
    assert.match(world.sent.at(-1) ?? '', /^🟠 Сторож Lunko Edge мовчить/)
    world.checkedAt = null
    await watch.round()
    assert.equal(world.sent.length, 2, 'unknown is the same silence: not told again')
    world.checkedAt = new Date(world.clock - 60_000).toISOString()
    world.upstream = 500
    await watch.round()
    world.upstream = 200
    await watch.round()
    await watch.round()
    assert.equal(world.sent.at(-1), '🟢 Сторож Lunko Edge знову перевіряє постачальників.')
  })

  it('says a message Telegram may have taken once more a round later, then counts it as told', async () => {
    const { make, settings, world } = rig(dataDir())
    const watch = make()
    await watch.round()
    world.edge = 'down'
    world.telegram = 'cut'
    await watch.round()
    assert.equal((await watch.round()).delivery, 'unsure')
    const second = await watch.round()
    assert.deepEqual([second.delivery, second.told], ['unsure', ['edge']], 'said twice: counted')
    assert.deepEqual([readState(settings.statePath).told.edge, readState(settings.statePath).unsure], ['down', null])
    assert.equal((await watch.round()).delivery, null, 'and not said a third time')
    assert.ok(world.logs.some((line) => line.endsWith('told edge: unsure, said twice: counted')))
  })

  it('says it again no sooner than a running round would, however often she starts', async () => {
    const { settings, start, world } = rig(dataDir())
    await start().settle()
    world.edge = 'down'
    world.clock += EDGE_WATCH_EVERY_MS
    await start().settle()
    world.clock += EDGE_WATCH_EVERY_MS
    world.telegram = 'cut'
    await start().settle()
    assert.equal(readState(settings.statePath).unsure?.at, world.clock, 'maybe taken')
    const tries = world.logs.length
    for (let i = 0; i < 4; i++) {
      world.clock += 30_000
      await start().settle()
    }
    assert.equal(
      world.logs.slice(tries).filter((line) => line.includes('said a moment ago, maybe taken')).length,
      4,
      'starts 30 s apart wait',
    )
    world.telegram = 'ok'
    world.clock += CONFIRM_AFTER_MS
    await start().settle()
    assert.equal(world.sent.filter((text) => text.startsWith('🔴')).length, 1)
    assert.equal(readState(settings.statePath).told.edge, 'down')
  })

  it('keeps what is owed until Telegram takes it, and a restart neither loses nor repeats it', async () => {
    const dir = dataDir()
    const { make, settings, world } = rig(dir)
    await make().round()
    world.edge = 'down'
    world.telegram = 'cut'
    await make().round()
    const unsure = await make().round()
    assert.equal(unsure.delivery, 'unsure')
    assert.equal(readState(settings.statePath).told.edge, 'up', 'still owed')
    world.telegram = 'refuse'
    assert.equal((await make().round()).delivery, 'not_sent')
    world.telegram = 'ok'
    const restarted = make()
    assert.deepEqual((await restarted.round()).told, ['edge'])
    assert.equal(world.sent.filter((text) => text.startsWith('🔴')).length, 1)
    await make().round()
    assert.equal(world.sent.filter((text) => text.startsWith('🔴')).length, 1, 'never told twice')
  })

  it('tells nothing of a change that went back before it could be told', async () => {
    const { make, world } = rig(dataDir())
    const watch = make()
    await watch.round()
    world.edge = 'down'
    world.telegram = 'refuse'
    await watch.round()
    await watch.round()
    world.edge = 'ok'
    world.telegram = 'ok'
    await watch.round()
    await watch.round()
    assert.equal(world.sent.length, 1, 'only the start line')
  })

  it('starts afresh from a state file it cannot read', async () => {
    const dir = dataDir()
    const { make, settings, world } = rig(dir)
    writeFileSync(settings.statePath, '{not json')
    await make().round()
    assert.match(world.sent[0] ?? '', /^Mia стежить/)
    assert.equal(JSON.parse(readFileSync(settings.statePath, 'utf8')).started, true)
  })

  it('adds a round on every start whose messaging fails at once, and tells a down Edge some minutes on', async () => {
    const { settings, start, world } = rig(dataDir())
    world.edge = 'down'
    // First start: the round under way is settled before she exits.
    await start().settle()
    assert.equal(readState(settings.statePath).next.edge, 'down', 'the round is recorded')
    assert.equal(world.sent.length, 1, 'only the line that she watches')
    assert.ok(!world.sent[0]?.includes('🔴'), 'one round is not enough to tell')
    // The platform starts her again at once: the round agrees, but too soon to count.
    world.clock += 30_000
    await start().settle()
    assert.equal(world.sent.length, 1)
    // Starts go on while Edge stays down: one some minutes after the first tells it.
    world.clock += CONFIRM_AFTER_MS
    await start().settle()
    assert.equal(world.sent.length, 2)
    assert.match(world.sent[1] ?? '', /^🔴 Lunko Edge не відповідає/)
    assert.equal(readState(settings.statePath).told.edge, 'down')
    world.clock += 30_000
    await start().settle()
    assert.equal(world.sent.length, 2, 'a later start tells nothing new')
  })

  it('tells nothing of a break under a minute, however many times the platform starts her in it', async () => {
    const { make, settings, start, world } = rig(dataDir())
    await start().settle()
    world.edge = 'down'
    world.clock += 5 * 60_000
    await start().settle()
    world.clock += 30_000
    await start().settle()
    world.edge = 'ok'
    world.clock += 30_000
    await start().settle()
    assert.deepEqual(readState(settings.statePath).next, {}, 'forgotten')
    const watch = make()
    await watch.round()
    await watch.round()
    assert.equal(world.sent.length, 1, 'only the line that she watches')
  })

  it('waits for the round under way at most the time given, and not at all when none runs', async () => {
    const { make, world } = rig(dataDir())
    const watch = make()
    const t0 = Date.now()
    await watch.settle(10)
    assert.ok(Date.now() - t0 < 1_000, 'nothing runs: no wait')
    let release: () => void = () => undefined
    world.onSleep = () => undefined
    world.edge = 'down'
    const hold = new Promise<void>((resolve) => {
      release = resolve
    })
    const slow = createEdgeWatch(rig(dataDir()).settings, {
      fetch: (async () => {
        await hold
        return new Response('', { status: 502 })
      }) as typeof fetch,
      sleep: async () => undefined,
      log: () => undefined,
    })
    const round = slow.round()
    const t1 = Date.now()
    await slow.settle(50)
    assert.ok(Date.now() - t1 < 1_000, 'gave up after the time given')
    release()
    assert.equal((await round).edge, 'down')
    assert.equal(SETTLE_MS, 60_000)
  })

  it('runs one round at a time', async () => {
    const { make, world } = rig(dataDir())
    const watch = make()
    const [a, b] = await Promise.all([watch.round(), watch.round()])
    assert.equal(a, b)
    assert.equal(world.tries, 1)
  })
})
