import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { exitMeaning, silentExits } from '../src/silent-exits.ts'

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
  })
})
