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
