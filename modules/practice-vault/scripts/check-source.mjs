#!/usr/bin/env node
// Checks the app's source tree for this module's marks (marks.mjs) outside this package: every file git
// tracks or would add (ignored files left out), except modules/practice-vault itself. The app carries none
// of the module's words, programs or native names outside the package: 0 of the marks, or exit 1. For
// contrast it also counts the marks inside the package.
//
//   node modules/practice-vault/scripts/check-source.mjs [app root]
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { holds, MARKS } from './marks.mjs'

const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..'))
const PACKAGE = 'modules/practice-vault/'

const listed = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
  cwd: root,
  encoding: 'utf8',
  maxBuffer: 64 * 1024 * 1024,
})
  .split('\0')
  .filter(Boolean)
const read = (file) => {
  try {
    return readFileSync(join(root, file), 'utf8')
  } catch {
    return '' // listed by git but gone from the disk (a deletion not yet committed)
  }
}
const outside = listed.filter((f) => !f.startsWith(PACKAGE))
const inside = listed.filter((f) => f.startsWith(PACKAGE))
const texts = new Map(listed.map((f) => [f, read(f)]))
const where = (files, mark) => files.filter((f) => holds(texts.get(f), mark))

console.log(`${root}: ${outside.length} file(s) outside ${PACKAGE}, ${inside.length} inside`)
let found = 0
let insideMarks = 0
for (const mark of MARKS) {
  const hits = where(outside, mark)
  if (hits.length > 0) found++
  if (where(inside, mark).length > 0) insideMarks++
  console.log(
    `${hits.length === 0 ? 'PASS' : 'FAIL'}  ${hits.length} file(s) outside  ${mark}${hits.length ? `: ${hits.join(', ')}` : ''}`,
  )
}
console.log(`outside the package: ${found} of ${MARKS.length} marks; inside it: ${insideMarks} of ${MARKS.length}`)
console.log(`RESULT: ${found === 0 ? 'PASS' : `FAIL (${found})`}`)
process.exit(found === 0 ? 0 : 1)
