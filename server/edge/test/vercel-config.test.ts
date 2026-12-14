import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { PROBE_RUN_MS, probeWorstCaseMs } from '../src/probe.ts'
import { MAX_DURATION_SECONDS, vercelBuild } from '../src/vercel-config.ts'

// What the Vercel build writes beside the bundle: Vercel Schedules call the sweep and the watcher.

describe('Lunko Edge · Vercel build', () => {
  it('has Vercel Schedules call both routes with a GET, and no Cron Jobs beside them', () => {
    const { outputConfig, functionConfig, summary } = vercelBuild({})
    assert.deepEqual(outputConfig.schedules, {
      sweep: { schedule: '*/5 * * * *', path: '/cron/sweep', requestMethod: 'GET' },
      probe: { schedule: '*/10 * * * *', path: '/cron/probe', requestMethod: 'GET' },
    })
    assert.equal(outputConfig.crons, undefined, 'never both: each route would run twice')
    assert.deepEqual(outputConfig.routes, [{ dest: '/index', src: '/(.*)' }])
    assert.equal(outputConfig.version, 3)
    assert.equal(functionConfig.maxDuration, MAX_DURATION_SECONDS)
    assert.deepEqual(functionConfig.regions, ['fra1'])
    assert.equal(summary, 'schedules · sweep */5 * * * * · probe */10 * * * *')
  })

  it('goes back to Cron Jobs on one setting, and takes other times', () => {
    const { outputConfig } = vercelBuild({
      EDGE_SCHEDULER: 'crons',
      EDGE_SWEEP_SCHEDULE: '0 6 * * *',
      EDGE_PROBE_SCHEDULE: ' */15 * * * * ',
    })
    assert.equal(outputConfig.schedules, undefined)
    assert.deepEqual(outputConfig.crons, [
      { path: '/cron/sweep', schedule: '0 6 * * *' },
      { path: '/cron/probe', schedule: '*/15 * * * *' },
    ])
  })

  it('refuses a setting it cannot use', () => {
    assert.throws(() => vercelBuild({ EDGE_SCHEDULER: 'both' }), /EDGE_SCHEDULER must be schedules or crons/)
    assert.throws(() => vercelBuild({ EDGE_SWEEP_SCHEDULE: 'hourly' }), /EDGE_SWEEP_SCHEDULE/)
    assert.throws(() => vercelBuild({ EDGE_PROBE_SCHEDULE: '* * * *' }), /EDGE_PROBE_SCHEDULE/)
  })

  it("gives the watcher the function's whole limit, and its run fits inside", () => {
    assert.equal(PROBE_RUN_MS, MAX_DURATION_SECONDS * 1000)
    assert.ok(probeWorstCaseMs() < PROBE_RUN_MS)
  })
})
