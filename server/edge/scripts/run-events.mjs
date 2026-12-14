// A reporter for `npm run test:db`: the runner's own events, one JSON line each, so that
// scripts/test-db.mjs can tell which test files ran to their end (src/silent-exits.ts). It keeps only
// the kind of event, the file, the test's name and its depth, never a test's output.
const KEPT = new Set(['test:enqueue', 'test:pass', 'test:fail', 'test:summary'])

export default async function* runEvents(source) {
  for await (const { type, data } of source) {
    if (!KEPT.has(type)) continue
    yield `${JSON.stringify({ type, file: data?.file, name: data?.name, nesting: data?.nesting })}\n`
  }
}
