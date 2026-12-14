// The suite with the database, run before every deploy: the same tests as `npm test`, with the
// Postgres stores run against a local database instead of skipped. It fails rather than skips when
// no local database is given, so a run without one never passes for this one.
//
// Beside the usual report it writes a TAP one, and names how each test file that failed as a whole
// ended (its exit code: src/silent-exits.ts), since the usual report says only "test failed".
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { silentExits } from '../src/silent-exits.ts'

const url = process.env.EDGE_TEST_DATABASE_URL ?? ''
let host = ''
try {
  host = new URL(url).hostname
} catch {
  // An empty or broken value is refused below.
}
if (!['127.0.0.1', 'localhost', '[::1]'].includes(host)) {
  console.error(
    'EDGE_TEST_DATABASE_URL: a local database (127.0.0.1, localhost or ::1) with every file of sql/ (and of sql/pending/, if any) applied, as lunko_edge',
  )
  process.exit(1)
}
const dir = mkdtempSync(join(tmpdir(), 'edge-test-db-'))
const tap = join(dir, 'report.tap')
const run = spawnSync(
  process.execPath,
  [
    '--test',
    '--test-reporter=spec',
    '--test-reporter-destination=stdout',
    '--test-reporter=tap',
    `--test-reporter-destination=${tap}`,
    'test/**/*.test.ts',
  ],
  { env: { ...process.env, EDGE_TEST_REQUIRE_DATABASE: '1' }, stdio: 'inherit' },
)
try {
  for (const exit of silentExits(readFileSync(tap, 'utf8'))) {
    console.error(
      `test:db: ${exit.file} failed as a whole: exit code ${exit.exitCode ?? 'none'}, signal ${exit.signal ?? 'none'}: ${exit.meaning}`,
    )
  }
} catch {
  // No TAP report: the run itself failed to start, and its own output says why.
}
rmSync(dir, { force: true, recursive: true })
process.exit(run.status ?? 1)
