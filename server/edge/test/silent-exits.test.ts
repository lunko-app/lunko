import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { pathToFileURL } from 'node:url'

import { exitMeaning, silentExits, unfinishedFiles, type RunEvent } from '../src/silent-exits.ts'

// The TAP report of a run where one file ended before its first test and another failed a test.
const TAP = [
  'TAP version 13',
  '# Subtest: Lunko Edge · watcher',
  'ok 1 - Lunko Edge · watcher',
  '  ---',
  '  duration_ms: 12.5',
  "  type: 'suite'",
  '  ...',
  // As the TAP reporter writes it: a backslash in a name is doubled.
  'not ok 2 - test\\\\postgres-stores.test.ts',
  '  ---',
  '  duration_ms: 866.6896',
  "  type: 'test'",
  "  location: 'H:\\\\edge\\\\test\\\\postgres-stores.test.ts:1:1'",
  "  failureType: 'testCodeFailure'",
  '  exitCode: 3221225794',
  '  signal: ~',
  "  error: 'test failed'",
  "  code: 'ERR_TEST_FAILURE'",
  '  ...',
  '# Subtest: Postgres watcher marks',
  'not ok 3 - Postgres watcher marks',
  '  ---',
  '  duration_ms: 40.1',
  "  type: 'suite'",
  "  failureType: 'subtestsFailed'",
  "  error: '1 subtest failed'",
  "  code: 'ERR_TEST_FAILURE'",
  '  ...',
  '1..3',
].join('\n')

describe('Lunko Edge · test files that fail as a whole', () => {
  it('are found in the TAP report with how they ended; a failed suite or test is not', () => {
    assert.deepEqual(silentExits(TAP), [
      {
        exitCode: 3221225794,
        file: 'test\\postgres-stores.test.ts',
        meaning: 'it could not start (0xC0000142: Windows ran out of desktop heap for new processes)',
        signal: null,
      },
    ])
    assert.deepEqual(silentExits('TAP version 13\nok 1 - all\n1..1\n'), [])
  })

  it('reads an exit code of 1 as an error or a quiet end, and names a signal', () => {
    assert.match(exitMeaning(1, null), /exited quietly or was ended from outside/)
    assert.equal(exitMeaning(null, 'SIGKILL'), 'stopped by SIGKILL')
    assert.match(exitMeaning(3221225477, null), /crashed/)
    assert.match(exitMeaning(3221226505, null), /Windows fail-fast .*0xC0000409/)
  })
})

describe('Lunko Edge · test files that end before their tests are done', () => {
  it('are the files without a summary of their own, with the tests they queued and never finished', () => {
    // The runner names a file by its full path, and the file itself by the path it was given.
    const at = (name: string) => `/work/edge/test/${name}`
    const events: RunEvent[] = [
      { type: 'test:enqueue', file: at('a.test.ts'), name: 'test\\a.test.ts', nesting: 0 },
      { type: 'test:enqueue', file: at('b.test.ts'), name: 'test\\b.test.ts', nesting: 0 },
      { type: 'test:enqueue', file: at('a.test.ts'), name: 'reads', nesting: 0 },
      { type: 'test:pass', file: at('a.test.ts'), name: 'reads', nesting: 0 },
      { type: 'test:summary', file: at('a.test.ts') },
      { type: 'test:enqueue', file: at('b.test.ts'), name: 'first', nesting: 0 },
      { type: 'test:enqueue', file: at('b.test.ts'), name: 'second', nesting: 0 },
      { type: 'test:enqueue', file: at('b.test.ts'), name: 'third', nesting: 0 },
      { type: 'test:pass', file: at('b.test.ts'), name: 'first', nesting: 0 },
      { type: 'test:summary' },
    ]
    assert.deepEqual(unfinishedFiles(events), [{ file: at('b.test.ts'), unfinished: ['second', 'third'] }])
  })

  it("are found in a real run of Node's runner, which itself passes them", () => {
    const dir = mkdtempSync(join(tmpdir(), 'edge-unfinished-'))
    try {
      mkdirSync(join(dir, 'test'))
      const write = (name: string, text: string) => writeFileSync(join(dir, 'test', name), text)
      write('a-whole.test.mjs', "import { test } from 'node:test'\ntest('runs', () => {})\n")
      write(
        'b-quiet.test.mjs',
        [
          "import { test } from 'node:test'",
          "test('first', () => {})",
          "test('exits', async () => { setTimeout(() => process.exit(0), 10); await new Promise(() => {}) })",
          "test('never', () => {})",
        ].join('\n'),
      )
      write('c-empty.test.mjs', '// no test\n')
      const log = join(dir, 'events.jsonl')
      const reporter = pathToFileURL(join(import.meta.dirname, '..', 'scripts', 'run-events.mjs')).href
      const run = spawnSync(
        process.execPath,
        ['--test', `--test-reporter=${reporter}`, `--test-reporter-destination=${log}`, 'test/*.test.mjs'],
        // Without the context this run gives its own files: a run inside a test file otherwise reports to it.
        { cwd: dir, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } },
      )
      assert.equal(run.status, 0, 'the runner passes them')
      const events = readFileSync(log, 'utf8')
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as RunEvent)
      const found = unfinishedFiles(events).map((file) => ({ ...file, file: file.file.replace(/^.*[\\/]/, '') }))
      assert.deepEqual(found, [
        { file: 'b-quiet.test.mjs', unfinished: ['exits', 'never'] },
        { file: 'c-empty.test.mjs', unfinished: [] },
      ])
    } finally {
      rmSync(dir, { force: true, recursive: true })
    }
  })
})
