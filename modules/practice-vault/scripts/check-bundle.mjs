#!/usr/bin/env node
// Checks an exported Android bundle (npx expo export --platform android --no-bytecode) for this module: a
// build without LUNKO_PQ=1 must hold none of its marks (words, programs, native module names); a build
// with it must hold all of them. Prints one line per mark and exits 1 on any miss.
//
//   node modules/practice-vault/scripts/check-bundle.mjs <export dir> absent|present
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { holds, MARKS } from './marks.mjs'

const [dir, expect] = process.argv.slice(2)
if (!dir || !['absent', 'present'].includes(expect)) {
  console.error('usage: check-bundle.mjs <export dir> absent|present')
  process.exit(64)
}

function files(at) {
  return readdirSync(at).flatMap((name) => {
    const path = join(at, name)
    return statSync(path).isDirectory() ? files(path) : [path]
  })
}

const bundles = files(dir).filter((f) => /\.(js|hbc|bundle)$/.test(f) && !f.endsWith('.map'))
if (bundles.length === 0) {
  console.error(`no bundle under ${dir}`)
  process.exit(1)
}
const text = bundles.map((f) => readFileSync(f, 'utf8')).join('\n')
let misses = 0
console.log(`${bundles.length} bundle file(s), ${text.length} characters; expecting the module ${expect}`)
for (const mark of MARKS) {
  const found = holds(text, mark)
  const ok = expect === 'present' ? found : !found
  if (!ok) misses++
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${found ? 'found  ' : 'absent '} ${mark}`)
}
console.log(`RESULT: ${misses === 0 ? 'PASS' : `FAIL (${misses})`}`)
process.exit(misses === 0 ? 0 : 1)
