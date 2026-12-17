// A test file whose process fails as a whole (it ends with an error outside its tests, or before it
// reports one) shows in the default report only as "test failed". An error thrown in it, or a database
// it cannot reach, names itself above that line; a process that ended quietly or was ended from outside
// leaves nothing. The TAP report keeps the exit code, which says how it ended. `npm run test:db` writes
// that report beside its own and prints this for each such file (scripts/test-db.mjs).

export interface SilentExit {
  file: string
  exitCode: number | null
  signal: string | null
  meaning: string
}

/** What an exit code of a test process says on its own. */
export function exitMeaning(exitCode: number | null, signal: string | null): string {
  if (signal !== null) return `stopped by ${signal}`
  switch (exitCode) {
    case 1:
      return 'with an error text above, that error; with none, it exited quietly or was ended from outside (on Windows a killed process ends with 1 too)'
    case 3221225477:
      return 'it crashed (access violation, 0xC0000005)'
    case 3221226505:
      return 'Windows fail-fast (0xC0000409): the process stopped outside the test report. Check the native stack and run the file separately.'
    case 3221225794:
      return 'it could not start (0xC0000142: Windows ran out of desktop heap for new processes)'
    case 3221225725:
      return 'it ran out of stack (0xC00000FD)'
    case 134:
      return 'it aborted (SIGABRT)'
    default:
      return 'an exit code the runner does not explain'
  }
}

/** The test files of a TAP report that failed as a whole ("test failed"), with how each ended. */
export function silentExits(tap: string): SilentExit[] {
  const found: SilentExit[] = []
  const blocks = tap.split(/\r?\n(?=not ok |ok )/)
  for (const block of blocks) {
    const head = /^not ok \d+ - (.+)$/m.exec(block)
    if (!head || !block.startsWith('not ok ') || !/\.test\.[cm]?[jt]s$/.test(head[1] ?? '')) continue
    if (!/^ {2}error: 'test failed'$/m.test(block) || !/^ {2}failureType: 'testCodeFailure'$/m.test(block)) continue
    const code = /^ {2}exitCode: (\d+|~)$/m.exec(block)?.[1]
    const signal = /^ {2}signal: (.+)$/m.exec(block)?.[1]
    const exitCode = code === undefined || code === '~' ? null : Number(code)
    const signalName = signal === undefined || signal === '~' ? null : signal.replace(/^'|'$/g, '')
    // TAP escapes a backslash and a hash in a name: the file's path as written.
    const file = (head[1] ?? '').replace(/\\(.)/g, '$1')
    found.push({ exitCode, file, meaning: exitMeaning(exitCode, signalName), signal: signalName })
  }
  return found
}

/** One event of the test runner, as scripts/run-events.mjs writes it. */
export interface RunEvent {
  type: string
  file?: string
  name?: string
  nesting?: number
}

export interface UnfinishedFile {
  file: string
  /** The tests it queued and never passed or failed, in the order queued. */
  unfinished: string[]
}

/**
 * The test files that did not run to their end: each file's own run reports a summary of it as it ends,
 * and a file that exits with code 0 before its tests are done reports none. The runner passes such a
 * file (a process that exits 0 has not failed), and a file that reported some tests first does not even
 * appear under its own name, so only its missing summary shows it. A file with no test at all is one too.
 */
export function unfinishedFiles(events: RunEvent[]): UnfinishedFile[] {
  const slash = (path: string) => path.replace(/\\/g, '/')
  const files: string[] = []
  const summed = new Set<string>()
  const open = new Map<string, Map<string, number>>()
  for (const event of events) {
    if (event.file === undefined) continue
    if (!files.includes(event.file)) files.push(event.file)
    if (event.type === 'test:summary') {
      summed.add(event.file)
      continue
    }
    // The file itself, as the runner names it beside its tests: a path the file's own path ends with.
    const name = event.name ?? ''
    if (event.nesting === 0 && /\.test\.[cm]?[jt]s$/.test(name) && slash(event.file).endsWith(slash(name))) continue
    const tests = open.get(event.file) ?? new Map<string, number>()
    open.set(event.file, tests)
    const key = `${event.nesting ?? 0}\u0000${name}`
    if (event.type === 'test:enqueue') tests.set(key, (tests.get(key) ?? 0) + 1)
    else if (event.type === 'test:pass' || event.type === 'test:fail') tests.set(key, (tests.get(key) ?? 0) - 1)
  }
  return files
    .filter((file) => !summed.has(file))
    .map((file) => ({
      file,
      unfinished: [...(open.get(file) ?? new Map<string, number>())]
        .filter(([, count]) => count > 0)
        .map(([key]) => key.slice(key.indexOf('\u0000') + 1)),
    }))
}
