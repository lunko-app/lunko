// The suite with the database, run before every deploy: the same tests as `npm test`, with the
// Postgres stores run against a local database instead of skipped. It fails rather than skips when
// no local database is given, so a run without one never passes for this one.
import { spawnSync } from 'node:child_process'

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
const run = spawnSync(process.execPath, ['--test', 'test/**/*.test.ts'], {
  env: { ...process.env, EDGE_TEST_REQUIRE_DATABASE: '1' },
  stdio: 'inherit',
})
process.exit(run.status ?? 1)
