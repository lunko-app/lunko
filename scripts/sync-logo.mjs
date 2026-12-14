// Copies the logo images the app ships from the brand's logo masters, byte for byte: into assets/images/logo/
// the launcher icon layers, the square icon, the splash marks and the web tab icon; into
// desktop/src-tauri/icons/ the computer's app icon, under the names the desktop shell reads.
// The app never redraws, resizes or edits the logo; the mark in the interface comes from
// scripts/sync-mark.mjs. Run from the app folder:
//
//   node scripts/sync-logo.mjs <path to the logo masters folder>           copy
//   node scripts/sync-logo.mjs <path to the logo masters folder> --check   fail if a copy differs
//
// Run again whenever the masters change; the copies are committed.

import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

const LOGO = 'assets/images/logo'
const DESKTOP_ICONS = 'desktop/src-tauri/icons'

/** Master file name -> where the app keeps its copy. */
const FILES = {
  // Android launcher icon, three layers: the mark with its Lime eye, the Twilight background, and the
  // same mark in one colour (eye as a shape) for the icon in the theme's colour.
  'lunko-android-icon-background-1024.png': `${LOGO}/lunko-android-icon-background-1024.png`,
  'lunko-android-icon-foreground-1024.png': `${LOGO}/lunko-android-icon-foreground-1024.png`,
  'lunko-android-icon-monochrome-1024.png': `${LOGO}/lunko-android-icon-monochrome-1024.png`,
  // Square icon: the mark with its Lime eye on Twilight.
  'lunko-app-icon-on-dark-1024.png': `${LOGO}/lunko-app-icon-on-dark-1024.png`,
  // Splash screen: the mark with its Lime eye, transparent, for the light and the dark system theme.
  'lunko-mark-on-dark-512.png': `${LOGO}/lunko-mark-on-dark-512.png`,
  'lunko-mark-on-light-512.png': `${LOGO}/lunko-mark-on-light-512.png`,
  // Web tab icon.
  'lunko-favicon-32.png': `${LOGO}/lunko-favicon-32.png`,
  // The computer's app (desktop/src-tauri/tauri.conf.json lists these four): the square icon drawn at each
  // size, and one Windows icon file of 16 to 256 px for the program, the taskbar and the installer.
  'lunko-desktop-icon-32.png': `${DESKTOP_ICONS}/32x32.png`,
  'lunko-desktop-icon-128.png': `${DESKTOP_ICONS}/128x128.png`,
  'lunko-desktop-icon-256.png': `${DESKTOP_ICONS}/128x128@2x.png`,
  'lunko-desktop-icon.ico': `${DESKTOP_ICONS}/icon.ico`,
}

const [source, flag] = process.argv.slice(2)
if (!source || source.startsWith('-') || (flag !== undefined && flag !== '--check')) {
  console.error('usage: node scripts/sync-logo.mjs <path to the logo masters folder> [--check]')
  process.exit(1)
}

const entries = Object.entries(FILES)
const differ = []
for (const [name, to] of entries) {
  const from = join(source, name)
  if (flag === '--check') {
    if (!existsSync(to) || !readFileSync(from).equals(readFileSync(to))) differ.push(to)
  } else {
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to)
  }
}

if (flag === '--check') {
  if (differ.length > 0) {
    console.error(`differ from the masters: ${differ.join(', ')}`)
    process.exit(1)
  }
  console.log(`logo: ${entries.length} files identical to the masters`)
} else {
  console.log(`logo: ${entries.length} files copied to ${LOGO} and ${DESKTOP_ICONS}`)
}
