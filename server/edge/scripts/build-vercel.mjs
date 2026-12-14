// Builds the Vercel Build Output (v3) for Lunko Edge: one Node function in Frankfurt that serves
// every route. Deploy with `vercel deploy --prebuilt`; secrets live only in the project settings.

import { mkdir, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = `${root}.vercel/output`
const fn = `${output}/functions/index.func`

await rm(output, { force: true, recursive: true })
await mkdir(fn, { recursive: true })

await build({
  // Some dependencies still call require(); an ESM bundle needs it defined.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  bundle: true,
  entryPoints: [`${root}src/vercel.ts`],
  format: 'esm',
  legalComments: 'none',
  logLevel: 'warning',
  outfile: `${fn}/index.mjs`,
  platform: 'node',
  target: 'node24',
})

const json = (value) => `${JSON.stringify(value, null, 2)}\n`

await writeFile(
  `${fn}/.vc-config.json`,
  json({
    handler: 'index.mjs',
    launcherType: 'Nodejs',
    maxDuration: 30,
    regions: ['fra1'],
    runtime: 'nodejs24.x',
    shouldAddHelpers: false,
  }),
)
// The sweep (src/sweep.ts): the scheduler calls it with `Authorization: Bearer <CRON_SECRET>`. Every five
// minutes by default; a plan that allows only daily jobs takes `EDGE_SWEEP_SCHEDULE="0 6 * * *"`.
const CRON = /^[0-9*/,-]+( [0-9*/,-]+){4}$/
const sweepSchedule = process.env.EDGE_SWEEP_SCHEDULE?.trim() || '*/5 * * * *'
if (!CRON.test(sweepSchedule)) {
  throw new Error('EDGE_SWEEP_SCHEDULE must be a five-field cron expression, such as */5 * * * *')
}
// The watcher (src/probe.ts): one cheap read of each provider, every ten minutes by default (144 calls a
// day to each); same secret, same caller.
const probeSchedule = process.env.EDGE_PROBE_SCHEDULE?.trim() || '*/10 * * * *'
if (!CRON.test(probeSchedule)) {
  throw new Error('EDGE_PROBE_SCHEDULE must be a five-field cron expression, such as */10 * * * *')
}
await writeFile(
  `${output}/config.json`,
  json({
    crons: [
      { path: '/cron/sweep', schedule: sweepSchedule },
      { path: '/cron/probe', schedule: probeSchedule },
    ],
    routes: [{ dest: '/index', src: '/(.*)' }],
    version: 3,
  }),
)

console.log(`build-vercel: ${output} · sweep ${sweepSchedule} · probe ${probeSchedule}`)
