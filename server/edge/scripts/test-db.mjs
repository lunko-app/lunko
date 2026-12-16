// The suite with the database, run before every deploy: the same tests as `npm test`, with the
// Postgres stores run against a local database instead of skipped. It fails rather than skips when
// no local database is given, so a run without one never passes for this one.
//
// Beside the usual report it writes a TAP one, and names how each test file that failed as a whole
// ended (its exit code: src/silent-exits.ts), since the usual report says only "test failed". It also
// keeps the runner's events (scripts/run-events.mjs) and fails the run when a test file did not run to
// its end: one that exits with code 0 before its tests are done passes the runner itself.
//
// The test files run one at a time here: they share one database, and some tests read figures of the
// whole database (the operator's counts, the hold policy), which a file writing beside them would move.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { silentExits, unfinishedFiles } from '../src/silent-exits.ts'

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
const events = join(dir, 'events.jsonl')
const run = spawnSync(
  process.execPath,
  [
    '--test',
    '--test-concurrency=1',
    '--test-reporter=spec',
    '--test-reporter-destination=stdout',
    '--test-reporter=tap',
    `--test-reporter-destination=${tap}`,
    `--test-reporter=${pathToFileURL(join(import.meta.dirname, 'run-events.mjs')).href}`,
    `--test-reporter-destination=${events}`,
    'test/**/*.test.ts',
  ],
  { env: { ...process.env, EDGE_TEST_REQUIRE_DATABASE: '1' }, stdio: 'inherit' },
)
const slash = (path) => path.replace(/\\/g, '/')
let failedWhole = []
try {
  failedWhole = silentExits(readFileSync(tap, 'utf8'))
  for (const exit of failedWhole) {
    console.error(
      `test:db: ${exit.file} failed as a whole: exit code ${exit.exitCode ?? 'none'}, signal ${exit.signal ?? 'none'}: ${exit.meaning}`,
    )
  }
} catch {
  // No TAP report: the run itself failed to start, and its own output says why.
}
let unfinished = 0
try {
  const lines = readFileSync(events, 'utf8').split('\n').filter(Boolean)
  for (const file of unfinishedFiles(lines.map((line) => JSON.parse(line)))) {
    // A file that failed as a whole is named above already, with its exit code.
    if (failedWhole.some((exit) => slash(file.file).endsWith(slash(exit.file)))) continue
    unfinished += 1
    console.error(
      `test:db: ${file.file} did not run to its end (it reported no summary), so its tests did not all run` +
        (file.unfinished.length > 0 ? `: never finished ${file.unfinished.join(' · ')}` : ': it reported no test'),
    )
  }
} catch {
  // No event log: the run itself failed to start, and its own output says why.
}
rmSync(dir, { force: true, recursive: true })
process.exit(run.status === 0 && unfinished > 0 ? 1 : (run.status ?? 1))
