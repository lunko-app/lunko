// Mia's image takes its files from server/xmtp through .dockerignore, which shuts everything out
// and then lets in only the files it names. A module the Dockerfile copies but the ignore file
// leaves out breaks the image build, and a module mia.ts imports but the Dockerfile does not copy
// breaks her start. These tests keep the three lists in step.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'

const root = join(import.meta.dirname, '..')
const read = (file: string) => readFileSync(join(root, file), 'utf8')

/** Files the Dockerfile copies from the build context. */
function copied(): string[] {
  return read('deploy/mia.Dockerfile')
    .split(/\r?\n/)
    .filter((line) => /^COPY\s/i.test(line))
    .flatMap((line) => {
      assert.ok(!/--from=/i.test(line), 'a copy from another stage needs its own check')
      const words = line
        .trim()
        .split(/\s+/)
        .slice(1)
        .filter((word) => !word.startsWith('--'))
      return words.slice(0, -1)
    })
}

/** What the ignore file lets into the build. */
function allowed(): Set<string> {
  const rules = read('.dockerignore')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
  assert.equal(rules[0], '*', 'the ignore file shuts everything out first')
  return new Set(rules.filter((rule) => rule.startsWith('!')).map((rule) => rule.slice(1)))
}

/** The modules of this folder that `entry` loads, itself included, followed through each import. */
function localModules(entry: string): string[] {
  const found = new Set<string>()
  const next = [entry]
  for (let file = next.pop(); file !== undefined; file = next.pop()) {
    if (found.has(file)) continue
    found.add(file)
    for (const match of read(file).matchAll(/\b(?:from|import)\s*\(?\s*['"]\.\/([\w.-]+\.ts)['"]/g)) {
      if (match[1]) next.push(match[1])
    }
  }
  return [...found].sort()
}

describe("Mia's image", () => {
  it('lets into the build every file the Dockerfile copies', () => {
    const files = copied()
    assert.ok(files.includes('package-lock.json') && files.includes('mia.ts'))
    const ignored = files.filter((file) => !allowed().has(file))
    assert.deepEqual(ignored, [], `left out of the build by .dockerignore: ${ignored.join(', ')}`)
  })

  it('copies every module of this folder that mia.ts loads', () => {
    const modules = localModules('mia.ts')
    assert.ok(modules.includes('retention.ts') && modules.includes('refund.ts'))
    const missing = modules.filter((file) => !copied().includes(file))
    assert.deepEqual(missing, [], `not copied into the image: ${missing.join(', ')}`)
  })
})
