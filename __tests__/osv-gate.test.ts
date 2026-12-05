import { describe, expect, it } from '@jest/globals'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const gate = join(__dirname, '..', 'scripts', 'osv-gate.mjs')
const dir = mkdtempSync(join(tmpdir(), 'osv-gate-'))
const noExceptions = join(dir, 'no-exceptions.json')
writeFileSync(noExceptions, '[]')
let reports = 0

// Exit code of the gate for a report with this content; undefined leaves no file at all.
function gateExit(content?: string): number | null {
  const report = join(dir, `report-${++reports}.json`)
  if (content !== undefined) writeFileSync(report, content)
  return spawnSync(process.execPath, [gate, report, '--exceptions', noExceptions], { encoding: 'utf8' }).status
}

function reportWith(maxSeverity: string): string {
  return JSON.stringify({
    results: [
      {
        source: { path: 'package-lock.json' },
        packages: [
          {
            package: { name: 'example', version: '1.0.0' },
            vulnerabilities: [{ id: 'GHSA-0000-0000-0000' }],
            groups: [{ ids: ['GHSA-0000-0000-0000'], max_severity: maxSeverity }],
          },
        ],
      },
    ],
  })
}

describe('osv-gate', () => {
  it('passes a clean report', () => {
    expect(gateExit('{"results":[]}')).toBe(0)
  })

  it('blocks a high finding and only reports a medium one', () => {
    expect(gateExit(reportWith('7.5'))).toBe(1)
    expect(gateExit(reportWith('5.0'))).toBe(0)
  })

  it('fails when the scanner left no report', () => {
    expect(gateExit()).toBe(2)
    expect(gateExit('')).toBe(2)
    expect(gateExit('osv-scanner: command not found')).toBe(2)
    expect(gateExit('{}')).toBe(2)
  })
})
