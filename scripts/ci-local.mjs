#!/usr/bin/env node
// Runs the CI checks of .github/workflows/ci.yml on this machine, in the same order,
// and stops at the first failure. Needs gitleaks and osv-scanner on PATH, or their
// paths in GITLEAKS_BIN and OSV_SCANNER_BIN.
//
// Usage: npm run ci:local

import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const gitleaks = process.env.GITLEAKS_BIN || 'gitleaks'
const osvScanner = process.env.OSV_SCANNER_BIN || 'osv-scanner'
const lockfiles = [
  'package-lock.json',
  'server/edge/package-lock.json',
  'server/xmtp/package-lock.json',
  'desktop/src-tauri/Cargo.lock',
].filter((file) => existsSync(file))
const report = join(mkdtempSync(join(tmpdir(), 'lunko-ci-')), 'osv-report.json')

// On Windows, npm and npx are .cmd shims that only a shell can start. The shell gets one
// quoted command line: Node warns when arguments are passed to a shell unescaped. Every
// other tool starts directly, so a missing binary fails with ENOENT. Through cmd.exe it
// would exit with 1, which the osv-scanner step accepts as "findings".
const needsShell = (command) => process.platform === 'win32' && (command === 'npm' || command === 'npx')
const quote = (arg) => (/^[\w./:=@-]+$/.test(arg) ? arg : `"${arg.replaceAll('"', '\\"')}"`)

function run(label, command, args, { cwd, okCodes = [0], captureTo } = {}) {
  const started = Date.now()
  process.stdout.write(`\n▶ ${label}\n  $ ${[command, ...args].join(' ')}${cwd ? `   (in ${cwd})` : ''}\n`)
  const options = { cwd, encoding: 'utf8', stdio: captureTo ? ['ignore', 'pipe', 'inherit'] : 'inherit' }
  const result = needsShell(command)
    ? spawnSync([command, ...args].map(quote).join(' '), { ...options, shell: true })
    : spawnSync(command, args, options)
  if (captureTo) writeFileSync(captureTo, result.stdout ?? '')
  const seconds = ((Date.now() - started) / 1000).toFixed(1)
  if (result.error || !okCodes.includes(result.status)) {
    const reason =
      result.error?.code === 'ENOENT'
        ? `${command} not found; put it on PATH or set GITLEAKS_BIN / OSV_SCANNER_BIN`
        : `exit ${result.status ?? result.error?.message}`
    console.error(`✖ ${label} failed (${reason}) after ${seconds}s`)
    process.exit(1)
  }
  console.log(`✔ ${label} (${seconds}s)`)
}

run('App · types', 'npx', ['tsc', '--noEmit'])
run('App · lint', 'npm', ['run', 'lint:check'])
run('App · format', 'npm', ['run', 'format:check'])
run('App · unit tests', 'npm', ['test', '--', '--ci'])
if (existsSync('server/edge/package.json')) {
  run('Lunko Edge · types', 'npm', ['run', 'typecheck'], { cwd: 'server/edge' })
  run('Lunko Edge · tests', 'npm', ['test'], { cwd: 'server/edge' })
}
if (existsSync('server/xmtp/package.json')) {
  run('Messaging server · types', 'npm', ['run', 'typecheck'], { cwd: 'server/xmtp' })
}
if (existsSync('desktop/src-tauri/Cargo.toml')) {
  run('Desktop shell · format', 'cargo', ['fmt', '--check'], { cwd: 'desktop/src-tauri' })
  // The shell embeds the window's files when it compiles. CI puts a stand-in page there; here the real web
  // build is used, so it has to exist.
  if (!existsSync('dist-desktop/index.html')) {
    console.error("✖ Desktop shell · unit tests need the window's files: run npm run desktop:web first")
    process.exit(1)
  }
  run('Desktop shell · unit tests', 'cargo', ['test', '--locked'], { cwd: 'desktop/src-tauri' })
}
run('Secrets · gitleaks (full history)', gitleaks, ['git', '--redact', '--exit-code', '1', '.'])
run(
  'Dependencies · osv-scanner',
  osvScanner,
  ['scan', 'source', '--format', 'json', ...lockfiles.flatMap((file) => ['--lockfile', file])],
  { captureTo: report, okCodes: [0, 1] },
)
run('Dependencies · gate', 'node', ['scripts/osv-gate.mjs', report])
console.log('\nAll CI checks passed.')
