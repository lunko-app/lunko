#!/usr/bin/env node
// The computer's app: its window is the web build of the desktop route tree (src/desktop/app), which
// the desktop shell (desktop/src-tauri) embeds. A desktop build is always a build for people: no
// device tools and no developer mode.
//
// Usage: npm run desktop:web     -> the window only, in dist-desktop/
//        npm run desktop:build   -> the window, then the shell and its installer (Tauri)
//
// Rust output follows CARGO_TARGET_DIR when it is set.

import { spawnSync } from 'node:child_process'

const env = { ...process.env, LUNKO_DESKTOP: '1', LUNKO_DEVICE_TOOLS: '0' }
const steps = {
  build: ['npx expo export --platform web --output-dir dist-desktop --clear', 'npx tauri build'],
  web: ['npx expo export --platform web --output-dir dist-desktop --clear'],
}

const step = process.argv[2]
if (!Object.hasOwn(steps, step)) {
  console.error(`Usage: node scripts/desktop.mjs ${Object.keys(steps).join('|')}`)
  process.exit(2)
}
for (const command of steps[step]) {
  // npx is a .cmd shim on Windows that only a shell can start; each command is a fixed line.
  const result = spawnSync(command, { env, shell: true, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}
