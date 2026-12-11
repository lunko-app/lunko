// Which money Mia asks for (money.ts): real money on mainnet by default, but only while she could
// send it back; practice money on devnet when the person's app is set to it, and otherwise.

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, describe, it } from 'node:test'

import {
  chooseMoney,
  greeting,
  type MoneyConfig,
  moneyFromEnv,
  PRACTICE,
  type QuotaFile,
  quotaSecret,
  RealMoneyQuota,
} from '../money.ts'
import type { PayCurrency } from '../pay-request.ts'
import { DEFAULT_RULES, type Network } from '../refund.ts'

const DAY = 24 * 60 * 60 * 1000
const NOON = Date.parse('2026-12-08T12:00:00Z')
const ON = { MIA_REFUNDS: 'on' } as const

describe('real money is on only together with refunds', () => {
  it('asks by default for 0.1 USDC on mainnet, and 0.001 SOL on devnet as practice money', () => {
    const money = moneyFromEnv(ON, DEFAULT_RULES)
    assert.deepEqual(money.real, {
      amount: '0.1',
      cluster: 'mainnet-beta',
      currency: 'USDC',
      kind: 'real',
      units: 100_000n,
    })
    assert.deepEqual(money.practice, {
      amount: '0.001',
      cluster: 'devnet',
      currency: 'SOL',
      kind: 'practice',
      units: 1_000_000n,
    })
    assert.equal(money.practice, PRACTICE)
  })

  it('never asks for real money without refunds, whatever the network setting says', () => {
    assert.equal(moneyFromEnv({}, null).real, null)
    assert.equal(moneyFromEnv({ MIA_PAY_NETWORK: 'mainnet' }, null).real, null)
    assert.equal(moneyFromEnv(ON, { ...DEFAULT_RULES, networks: ['devnet'] }).real, null, 'nor without mainnet refunds')
  })

  it('asks in practice money only with MIA_PAY_NETWORK=devnet', () => {
    assert.equal(moneyFromEnv({ ...ON, MIA_PAY_NETWORK: 'devnet' }, DEFAULT_RULES).real, null)
  })

  it('takes SOL or SKR instead of USDC, each with its own micro-amount', () => {
    assert.deepEqual(moneyFromEnv({ ...ON, MIA_PAY_CURRENCY: 'SOL' }, DEFAULT_RULES).real, {
      amount: '0.001',
      cluster: 'mainnet-beta',
      currency: 'SOL',
      kind: 'real',
      units: 1_000_000n,
    })
    assert.deepEqual(moneyFromEnv({ ...ON, MIA_PAY_CURRENCY: 'SKR' }, DEFAULT_RULES).real?.units, 10_000_000n)
    assert.deepEqual(moneyFromEnv({ ...ON, MIA_PAY_AMOUNT: '0.25' }, DEFAULT_RULES).real?.units, 250_000n)
  })

  it('stops at start on a setting it cannot read, or an amount one refund would not send back', () => {
    const fails = (env: Record<string, string>) => assert.throws(() => moneyFromEnv({ ...ON, ...env }, DEFAULT_RULES))
    fails({ MIA_PAY_NETWORK: 'testnet' })
    fails({ MIA_PAY_CURRENCY: 'BTC' })
    fails({ MIA_PAY_CURRENCY: 'usdc' })
    fails({ MIA_PAY_AMOUNT: '1e3' })
    fails({ MIA_PAY_AMOUNT: '-1' })
    fails({ MIA_PAY_AMOUNT: '0' })
    fails({ MIA_PAY_AMOUNT: '0.0000001' })
    fails({ MIA_PAY_AMOUNT: '1.000001' })
    assert.doesNotThrow(() => moneyFromEnv({ ...ON, MIA_PAY_AMOUNT: '1' }, DEFAULT_RULES), 'exactly the largest refund')
  })
})

describe("the person's greeting names their money", () => {
  it('reads the greeting the app sends from "Say hi"', () => {
    assert.equal(greeting('lunko://hello/solana'), 'real')
    assert.equal(greeting('lunko://hello/solana-devnet'), 'practice')
    assert.equal(greeting('  lunko://hello/solana-devnet\n'), 'practice')
  })

  it('gives a plain greeting, typed or from an older app, the default', () => {
    for (const text of ['👋', 'hi', 'Hello!', 'hey.', 'Привіт', 'вітаю!', 'hola '])
      assert.equal(greeting(text), 'real', text)
  })

  it('takes nothing else for a greeting', () => {
    for (const text of [
      'hello there',
      'lunko://hello/solana-devnet?x=1',
      'lunko://hello/ethereum',
      'lunko://hello/',
      'xlunko://hello/solana',
      'lunko://asset/solana/DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263',
      '',
    ]) {
      assert.equal(greeting(text), null, text)
    }
  })
})

describe('what she asks for in a conversation', () => {
  const real = moneyFromEnv(ON, DEFAULT_RULES)
  const off: MoneyConfig = moneyFromEnv({}, null)

  function setup(room: boolean | 'fails' = true) {
    const clock = { now: NOON }
    const calls: [PayCurrency, bigint, Network][] = []
    return {
      calls,
      clock,
      quota: new RealMoneyQuota(DEFAULT_RULES.senderDailyCount, () => clock.now),
      room: async (currency: PayCurrency, units: bigint, network: Network) => {
        calls.push([currency, units, network])
        if (room === 'fails') throw new Error('Lunko Edge RPC: HTTP 502')
        return room
      },
    }
  }

  it('real money, when she could send the payment back now', async () => {
    const { calls, quota, room } = setup()
    const choice = await chooseMoney({ config: real, conversation: 'a', quota, room, wants: 'real' })
    assert.deepEqual(choice, { ask: real.real })
    assert.deepEqual(calls, [['USDC', 100_000n, 'mainnet']])
  })

  it('practice money when the person is set to it, without a look at her funds', async () => {
    const { calls, quota, room } = setup()
    const choice = await chooseMoney({ config: real, conversation: 'a', quota, room, wants: 'practice' })
    assert.deepEqual(choice, { ask: PRACTICE, reason: 'set_by_person' })
    assert.deepEqual(calls, [])
    assert.ok(
      quota.has('a') &&
        (await chooseMoney({ config: real, conversation: 'a', quota, room, wants: 'real' })).ask.kind === 'real',
    )
  })

  it('practice money while real money is off', async () => {
    const { calls, quota, room } = setup()
    assert.deepEqual(await chooseMoney({ config: off, conversation: 'a', quota, room, wants: 'real' }), {
      ask: PRACTICE,
      reason: 'real_off',
    })
    assert.deepEqual(calls, [])
  })

  it('practice money when she could not send it back, or cannot tell', async () => {
    for (const room of [false, 'fails'] as const) {
      const state = setup(room)
      const choice = await chooseMoney({
        config: real,
        conversation: 'a',
        quota: state.quota,
        room: state.room,
        wants: 'real',
      })
      assert.deepEqual(choice, { ask: PRACTICE, reason: 'no_room' })
    }
  })

  it('real money at most three times a day in one conversation, as one sender is refunded, and again the next day', async () => {
    const { clock, quota, room } = setup()
    const ask = (conversation: string) => chooseMoney({ config: real, conversation, quota, room, wants: 'real' })
    for (let round = 0; round < DEFAULT_RULES.senderDailyCount; round += 1)
      assert.equal((await ask('a')).ask.kind, 'real')
    assert.deepEqual(await ask('a'), { ask: PRACTICE, reason: 'quota' })
    assert.equal((await ask('b')).ask.kind, 'real', 'another conversation still gets real money')
    clock.now += DAY
    assert.equal((await ask('a')).ask.kind, 'real')
  })

  it('counts only the real money it asked for', async () => {
    const state = setup(false)
    for (let round = 0; round < 5; round += 1) {
      await chooseMoney({ config: real, conversation: 'a', quota: state.quota, room: state.room, wants: 'real' })
    }
    assert.ok(state.quota.has('a'), 'no room is no request in real money')
  })
})

describe('the quota on her volume', () => {
  const real = moneyFromEnv(ON, DEFAULT_RULES)
  const folder = mkdtempSync(join(tmpdir(), 'mia-quota-'))
  after(() => rmSync(folder, { force: true, recursive: true }))
  const room = async () => true
  const CONVERSATION = 'f0c1a2b3d4e5f60718293a4b5c6d7e8f'
  let files = 0

  function fileAt(clock: { now: number }) {
    const file: QuotaFile = {
      path: join(folder, `quota-${(files += 1)}.jsonl`),
      secret: quotaSecret(new Uint8Array(32).fill(7)),
    }
    return { file, open: () => new RealMoneyQuota(DEFAULT_RULES.senderDailyCount, () => clock.now, file) }
  }

  it('outlives a restart: a conversation asked three times today is not asked a fourth time', async () => {
    const clock = { now: NOON }
    const { open } = fileAt(clock)
    const before = open()
    for (let round = 0; round < DEFAULT_RULES.senderDailyCount; round += 1) {
      assert.equal(
        (await chooseMoney({ config: real, conversation: CONVERSATION, quota: before, room, wants: 'real' })).ask.kind,
        'real',
      )
    }
    const restarted = open()
    assert.deepEqual(
      await chooseMoney({ config: real, conversation: CONVERSATION, quota: restarted, room, wants: 'real' }),
      {
        ask: PRACTICE,
        reason: 'quota',
      },
    )
    assert.ok(restarted.has('another conversation'))
  })

  it('keeps no conversation id: the UTC day and a keyed hash only', () => {
    const clock = { now: NOON }
    const { file, open } = fileAt(clock)
    open().take(CONVERSATION)
    const text = readFileSync(file.path, 'utf8')
    assert.ok(!text.includes(CONVERSATION))
    const lines = text
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line) as Record<string, unknown>)
    assert.equal(lines.length, 1)
    assert.deepEqual(Object.keys(lines[0] ?? {}).sort(), ['c', 'day', 'v'])
    assert.equal(lines[0]?.day, '2026-12-08')
    assert.match(String(lines[0]?.c), /^[A-Za-z0-9_-]{22}$/)
    const other: QuotaFile = { path: join(folder, 'other-key.jsonl'), secret: quotaSecret(new Uint8Array(32).fill(8)) }
    new RealMoneyQuota(DEFAULT_RULES.senderDailyCount, () => clock.now, other).take(CONVERSATION)
    assert.notEqual(JSON.parse(readFileSync(other.path, 'utf8')).c, lines[0]?.c, 'another key, another hash')
  })

  it('starts a new UTC day from nothing, and the day before leaves the file at start and on the timer', () => {
    const clock = { now: NOON }
    const { file, open } = fileAt(clock)
    const today = open()
    for (let round = 0; round < DEFAULT_RULES.senderDailyCount; round += 1) today.take(CONVERSATION)
    clock.now += DAY
    assert.ok(today.has(CONVERSATION), 'a new day in memory')
    today.take('b')
    today.prune()
    assert.deepEqual(
      readFileSync(file.path, 'utf8')
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line).day),
      ['2026-12-09'],
      'the timer leaves only today',
    )
    clock.now += DAY
    open()
    assert.equal(readFileSync(file.path, 'utf8'), '', 'a start on a later day empties it')
  })

  it('skips a line it cannot read and counts the rest', () => {
    const clock = { now: NOON }
    const { file, open } = fileAt(clock)
    const quota = open()
    quota.take(CONVERSATION)
    quota.take(CONVERSATION)
    writeFileSync(file.path, `${readFileSync(file.path, 'utf8')}not json\n{"v":2,"day":"2026-12-08","c":"x"}\n`)
    const restarted = open()
    assert.ok(restarted.has(CONVERSATION), 'two of three')
    restarted.take(CONVERSATION)
    assert.ok(!restarted.has(CONVERSATION))
    assert.equal(readFileSync(file.path, 'utf8').trim().split('\n').length, 3, 'the unreadable lines left at start')
  })

  it('asks in practice money when the request cannot be written down', async () => {
    const clock = { now: NOON }
    const quota = new RealMoneyQuota(DEFAULT_RULES.senderDailyCount, () => clock.now, {
      path: join(folder, 'missing-folder', 'quota.jsonl'),
      secret: quotaSecret(new Uint8Array(32)),
    })
    assert.deepEqual(await chooseMoney({ config: real, conversation: CONVERSATION, quota, room, wants: 'real' }), {
      ask: PRACTICE,
      reason: 'quota_unsaved',
    })
    assert.ok(quota.has(CONVERSATION), 'nothing counted')
  })
})
