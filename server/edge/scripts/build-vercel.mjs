// Builds the Vercel Build Output (v3) for Lunko Edge: one Node function in Frankfurt that serves
// every route. Deploy with `vercel deploy --prebuilt`; secrets live only in the project settings.

import { mkdir, rm, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import { build } from 'esbuild'

import { vercelBuild } from '../src/vercel-config.ts'

const root = fileURLToPath(new URL('..', import.meta.url))
const output = `${root}.vercel/output`
const fn = `${output}/functions/index.func`

// The function's settings and the schedules (src/vercel-config.ts): a bad setting stops the build here,
// before the last output is removed.
const { functionConfig, outputConfig, summary } = vercelBuild(process.env)

await rm(output, { force: true, recursive: true })
await mkdir(fn, { recursive: true })

await build({
  // Some dependencies still call require(); an ESM bundle needs it defined.
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
  bundle: true,
  entryPoints: [`${root}src/vercel.ts`],
  format: 'esm',
  legalComments: 'none',
  logLevel: 'warning',
  outfile: `${fn}/index.mjs`,
  platform: 'node',
  target: 'node24',
})

const json = (value) => `${JSON.stringify(value, null, 2)}\n`

await writeFile(`${fn}/.vc-config.json`, json(functionConfig))
await writeFile(`${output}/config.json`, json(outputConfig))

console.log(`build-vercel: ${output} · ${summary}`)
