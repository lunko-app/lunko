// Mia's message stream (stream.ts): one bad message is logged and skipped; the stream failing or
// ending stops her with exit code 1 and a line that says why; a stop she was asked for ends with 0.

import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { readMessages, type ReadMessagesOptions } from '../stream.ts'

type Message = { id: string; text: string }

/** A stream that hands over `messages`, then fails with `error` or ends. */
async function* streamOf(messages: Message[], error?: unknown): AsyncGenerator<Message> {
  for (const message of messages) yield message
  if (error !== undefined) throw error
}

function harness(overrides: Partial<ReadMessagesOptions<Message>> & { streams: (() => AsyncIterable<Message>)[] }) {
  const lines: string[] = []
  const handled: string[] = []
  const told: boolean[] = []
  const slept: number[] = []
  const abort = new AbortController()
  const streams = [...overrides.streams]
  const options: ReadMessagesOptions<Message> = {
    handle: async (message) => {
      if (message.text.startsWith('bad')) throw new TypeError(`cannot read ${message.text}`)
      handled.push(message.id)
    },
    heldElsewhere: (error) => (error as { details?: { code?: unknown } })?.details?.code === 'ConsumerOwned',
    log: (line) => lines.push(line),
    open: () => {
      const next = streams.shift()
      assert.ok(next, 'no more streams to open')
      return next()
    },
    signal: abort.signal,
    sleep: async (ms) => {
      slept.push(ms)
    },
    streaming: (open) => told.push(open),
    ...overrides,
  }
  return { abort, handled, lines, options, slept, told }
}

describe("Mia's message stream", () => {
  it('logs a message that fails by its kind only and goes on with the next ones', async () => {
    const messages = [
      { id: 'm1', text: 'hello' },
      { id: 'm2', text: 'bad secret words 0xabc' },
      { id: 'm3', text: 'bad again' },
      { id: 'm4', text: 'still here' },
    ]
    const run = harness({ streams: [() => streamOf(messages, new Error('closed'))] })
    assert.equal(await readMessages(run.options), 1)
    assert.deepEqual(run.handled, ['m1', 'm4'])
    const skipped = run.lines.filter((line) => line.startsWith('A message could not be handled'))
    assert.deepEqual(skipped, [
      'A message could not be handled (TypeError); the next one goes on',
      'A message could not be handled (TypeError); the next one goes on',
    ])
    for (const line of run.lines) {
      assert.doesNotMatch(line, /secret|0xabc|bad|m2|m3/, 'no message text and no identifier in the log')
    }
  })

  it('stops with exit code 1 and says why when the stream fails', async () => {
    const failure = Object.assign(new Error('transport broke for inbox 1234'), { code: 'StreamFailed' })
    const run = harness({ streams: [() => streamOf([{ id: 'm1', text: 'hi' }], failure)] })
    assert.equal(await readMessages(run.options), 1)
    assert.deepEqual(run.lines, [
      'The message stream failed (StreamFailed); stopping with exit code 1 to be started again',
    ])
    assert.deepEqual(run.told, [true, false])
  })

  it('stops with exit code 1 and says why when the stream ends on its own', async () => {
    const run = harness({ streams: [() => streamOf([{ id: 'm1', text: 'hi' }])] })
    assert.equal(await readMessages(run.options), 1)
    assert.deepEqual(run.handled, ['m1'])
    assert.deepEqual(run.lines, ['The message stream ended on its own; stopping with exit code 1 to be started again'])
    assert.deepEqual(run.told, [true, false])
  })

  it('stops with exit code 1 when the stream cannot even be opened', async () => {
    const run = harness({
      streams: [
        () => {
          throw new RangeError('no client')
        },
      ],
    })
    assert.equal(await readMessages(run.options), 1)
    assert.deepEqual(run.lines, [
      'The message stream failed (RangeError); stopping with exit code 1 to be started again',
    ])
    assert.deepEqual(run.told, [false], 'never said to be streaming')
  })

  it('waits and opens again while a Mia stopped a moment ago still holds the reader', async () => {
    const held = Object.assign(new Error('held'), { details: { code: 'ConsumerOwned' } })
    const run = harness({
      retryMs: 10_000,
      streams: [() => streamOf([], held), () => streamOf([{ id: 'm1', text: 'hi' }])],
    })
    assert.equal(await readMessages(run.options), 1)
    assert.deepEqual(run.slept, [10_000])
    assert.deepEqual(run.handled, ['m1'])
    assert.equal(run.lines[0], 'The message reader is still held by a Mia that stopped a moment ago; retrying in 10 s')
    assert.deepEqual(run.told, [true, false, true, false])
  })

  it('ends with exit code 0 when she is asked to stop, whether the stream then ends or fails', async () => {
    for (const error of [undefined, new Error('aborted')]) {
      const run = harness({ streams: [] })
      run.options.open = () =>
        (async function* () {
          yield { id: 'm1', text: 'hi' }
          run.abort.abort()
          if (error) throw error
        })()
      assert.equal(await readMessages(run.options), 0)
      assert.deepEqual(run.lines, [])
      assert.deepEqual(run.handled, ['m1'])
    }
    const stopped = harness({ streams: [] })
    stopped.abort.abort()
    assert.equal(await readMessages(stopped.options), 0, 'stopped before it opened anything')
    assert.deepEqual(stopped.told, [])
  })
})
