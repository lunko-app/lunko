// What the Vercel build writes beside the bundle (scripts/build-vercel.mjs): the function's settings and
// who calls the sweep and the watcher, and when. Here, so that the tests read the very values deployed.

/** The longest one request may run on Vercel; the watcher's run fits inside it (src/probe.ts). */
export const MAX_DURATION_SECONDS = 30

const CRON = /^[0-9*/,-]+( [0-9*/,-]+){4}$/

export interface VercelBuild {
  /** `functions/index.func/.vc-config.json`. */
  functionConfig: Record<string, unknown>
  /** `config.json` of the Build Output. */
  outputConfig: Record<string, unknown>
  /** One line for the build log. */
  summary: string
}

/** The two files from the build-time settings; throws on a setting it cannot use. */
export function vercelBuild(env: Record<string, string | undefined>): VercelBuild {
  // The sweep (src/sweep.ts), every five minutes by default; a plan that allows only daily jobs takes
  // `EDGE_SWEEP_SCHEDULE="0 6 * * *"`.
  const sweep = env.EDGE_SWEEP_SCHEDULE?.trim() || '*/5 * * * *'
  if (!CRON.test(sweep)) {
    throw new Error('EDGE_SWEEP_SCHEDULE must be a five-field cron expression, such as */5 * * * *')
  }
  // The watcher (src/probe.ts): one cheap read of each provider, every ten minutes by default.
  const probe = env.EDGE_PROBE_SCHEDULE?.trim() || '*/10 * * * *'
  if (!CRON.test(probe)) {
    throw new Error('EDGE_PROBE_SCHEDULE must be a five-field cron expression, such as */10 * * * *')
  }
  // Who calls them, with `Authorization: Bearer <CRON_SECRET>`: Vercel Schedules by default, as path
  // schedules that send a GET; `EDGE_SCHEDULER=crons` goes back to Vercel Cron Jobs. Never both in one
  // build: each route would run twice an occurrence.
  const scheduler = env.EDGE_SCHEDULER?.trim() || 'schedules'
  if (scheduler !== 'schedules' && scheduler !== 'crons') throw new Error('EDGE_SCHEDULER must be schedules or crons')
  const jobs = [
    { name: 'sweep', path: '/cron/sweep', schedule: sweep },
    { name: 'probe', path: '/cron/probe', schedule: probe },
  ]
  return {
    functionConfig: {
      handler: 'index.mjs',
      launcherType: 'Nodejs',
      maxDuration: MAX_DURATION_SECONDS,
      regions: ['fra1'],
      runtime: 'nodejs24.x',
      shouldAddHelpers: false,
    },
    outputConfig: {
      ...(scheduler === 'schedules'
        ? {
            schedules: Object.fromEntries(
              jobs.map(({ name, path, schedule }) => [name, { schedule, path, requestMethod: 'GET' }]),
            ),
          }
        : { crons: jobs.map(({ path, schedule }) => ({ path, schedule })) }),
      routes: [{ dest: '/index', src: '/(.*)' }],
      version: 3,
    },
    summary: `${scheduler} · sweep ${sweep} · probe ${probe}`,
  }
}
