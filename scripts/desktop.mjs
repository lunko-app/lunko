#!/usr/bin/env node
// The computer's app: its window is the web build of the desktop route tree (src/desktop/app), which
// the desktop shell (desktop/src-tauri) embeds. A desktop build is always a build for people: no
// device tools and no developer mode.
//
// Usage: npm run desktop:web     -> the window only, in dist-desktop/
//        npm run desktop:build   -> the window, then the shell and its installer (Tauri)
//        node scripts/desktop.mjs env  -> prints the LUNKO_* settings the steps get, runs nothing
//
// Rust output follows CARGO_TARGET_DIR when it is set.
//
// The desktop settings go to the steps this script starts and nowhere else: the shell that runs it keeps
// its own environment, nothing is written to a file, and Metro keeps the desktop transforms in a cache of
// their own (metro.config.js). A store build later in the same shell sees none of them, and app.config.ts
// refuses LUNKO_DESKTOP and LUNKO_FLAVOR=desktop with the store's id anyway. The other way round, the
// shell's application id and flavor stay out of the desktop build: the computer's app is no store APK.

import { spawnSync } from 'node:child_process'

/** The environment of the desktop steps: the shell's, with the desktop settings and no Android build choice. */
function desktopEnv(shell) {
  const env = { ...shell, LUNKO_DESKTOP: '1', LUNKO_DEVICE_TOOLS: '0' }
  delete env.LUNKO_ANDROID_PACKAGE
  delete env.LUNKO_FLAVOR
  return env
}

const steps = {
  build: ['npx expo export --platform web --output-dir dist-desktop --clear', 'npx tauri build'],
  env: [],
  web: ['npx expo export --platform web --output-dir dist-desktop --clear'],
}

const step = process.argv[2]
if (!Object.hasOwn(steps, step)) {
  console.error(`Usage: node scripts/desktop.mjs ${Object.keys(steps).join('|')}`)
  process.exit(2)
}
const env = desktopEnv(process.env)
if (step === 'env') {
  // Only the build's own settings: the environment may hold other values that never belong in a log.
  const settings = Object.fromEntries(
    Object.entries(env)
      .filter(([name]) => name.startsWith('LUNKO_'))
      .sort(),
  )
  console.log(JSON.stringify(settings))
}
for (const command of steps[step]) {
  // npx is a .cmd shim on Windows that only a shell can start; each command is a fixed line.
  const result = spawnSync(command, { env, shell: true, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
}
