#!/usr/bin/env node
// Dependency gate for an osv-scanner JSON report.
//
// Policy: the build fails on any high or critical vulnerability (CVSS >= 7.0, or a
// HIGH/CRITICAL advisory rating), and on any finding whose severity is unknown,
// unless the advisory is listed in osv-exceptions.json with a written reason and an
// expiry date. Medium and low findings are printed so that a person reads them.
// A missing, empty or malformed report fails too (exit 2): it means the scan did not
// run, not that it found nothing.
//
// Usage: node scripts/osv-gate.mjs <osv-report.json> [--exceptions <file>]

import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const reportPath = args.find((arg) => !arg.startsWith('--'))
if (!reportPath) {
  console.error('usage: node scripts/osv-gate.mjs <osv-report.json> [--exceptions <file>]')
  process.exit(2)
}
const exceptionsFlag = args.indexOf('--exceptions')
const exceptionsPath =
  exceptionsFlag >= 0
    ? args[exceptionsFlag + 1]
    : join(dirname(fileURLToPath(import.meta.url)), '..', 'osv-exceptions.json')

function readReport(path) {
  const text = existsSync(path) ? readFileSync(path, 'utf8') : ''
  let parsed
  try {
    parsed = text.trim() ? JSON.parse(text) : undefined
  } catch {
    parsed = undefined
  }
  if (!parsed || typeof parsed !== 'object' || !('results' in parsed)) {
    console.error(`osv gate: ${path} is not an osv-scanner JSON report; the scan did not run`)
    process.exit(2)
  }
  return parsed
}

const report = readReport(reportPath)
const exceptions = existsSync(exceptionsPath) ? JSON.parse(readFileSync(exceptionsPath, 'utf8')) : []
const today = new Date().toISOString().slice(0, 10)

const RATING_TO_LEVEL = { CRITICAL: 'critical', HIGH: 'high', MODERATE: 'medium', MEDIUM: 'medium', LOW: 'low' }

function levelOf(group, vulnerabilities) {
  const score = Number.parseFloat(group.max_severity)
  if (Number.isFinite(score)) {
    if (score >= 9) return 'critical'
    if (score >= 7) return 'high'
    if (score >= 4) return 'medium'
    return 'low'
  }
  const ratings = vulnerabilities
    .filter((vuln) => group.ids.includes(vuln.id))
    .map((vuln) => RATING_TO_LEVEL[String(vuln.database_specific?.severity ?? '').toUpperCase()])
    .filter(Boolean)
  for (const level of ['critical', 'high', 'medium', 'low']) {
    if (ratings.includes(level)) return level
  }
  return 'unknown'
}

function exceptionFor(ids) {
  return exceptions.find((entry) => ids.includes(entry.id) && entry.reason && entry.until >= today)
}

const blocking = []
const reported = []
for (const result of report.results ?? []) {
  for (const pkg of result.packages ?? []) {
    const vulnerabilities = pkg.vulnerabilities ?? []
    for (const group of pkg.groups ?? []) {
      const level = levelOf(group, vulnerabilities)
      const finding = {
        ids: group.ids,
        level,
        package: `${pkg.package.name}@${pkg.package.version}`,
        source: result.source?.path ?? '',
      }
      const blocks = level === 'critical' || level === 'high' || level === 'unknown'
      if (blocks && !exceptionFor(group.ids)) blocking.push(finding)
      else reported.push({ ...finding, exception: exceptionFor(group.ids)?.reason })
    }
  }
}

const line = (f) => `  ${f.level.padEnd(8)} ${f.package.padEnd(36)} ${f.ids.join(', ')}  (${f.source})`
if (reported.length) {
  console.log(`Reported, not blocking (${reported.length}):`)
  for (const finding of reported) {
    console.log(line(finding) + (finding.exception ? `\n           exception: ${finding.exception}` : ''))
  }
}
if (blocking.length) {
  console.error(`Blocking: ${blocking.length} high, critical or unrated finding(s):`)
  for (const finding of blocking) console.error(line(finding))
  process.exit(1)
}
console.log(`osv gate: 0 blocking findings, ${reported.length} reported.`)
