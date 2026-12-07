// Copies the logo images the app ships from the brand's logo masters into assets/images/logo/,
// byte for byte: the launcher icon layers, the square icon, the splash marks and the web tab icon.
// The app never redraws or edits the logo (B-01); the mark in the interface comes from
// scripts/sync-mark.mjs. Run from the app folder:
//
//   node scripts/sync-logo.mjs <path to the logo masters folder>           copy
//   node scripts/sync-logo.mjs <path to the logo masters folder> --check   fail if a copy differs
//
// Run again whenever the masters change; the copies are committed.

import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const FILES = [
  // Android launcher icon, three layers: the mark with its Lime eye, the Twilight background, and the
  // same mark in one colour (eye as a shape) for the icon in the theme's colour.
  'lunko-android-icon-background-1024.png',
  'lunko-android-icon-foreground-1024.png',
  'lunko-android-icon-monochrome-1024.png',
  // Square icon: the mark with its Lime eye on Twilight.
  'lunko-app-icon-on-dark-1024.png',
  // Splash screen: the mark with its Lime eye, transparent, for the light and the dark system theme.
  'lunko-mark-on-dark-512.png',
  'lunko-mark-on-light-512.png',
  // Web tab icon.
  'lunko-favicon-32.png',
]

const [source, flag] = process.argv.slice(2)
if (!source || source.startsWith('-') || (flag !== undefined && flag !== '--check')) {
  console.error('usage: node scripts/sync-logo.mjs <path to the logo masters folder> [--check]')
  process.exit(1)
}

const target = 'assets/images/logo'
const differ = []
mkdirSync(target, { recursive: true })
for (const name of FILES) {
  const from = join(source, name)
  const to = join(target, name)
  if (flag === '--check') {
    if (!existsSync(to) || !readFileSync(from).equals(readFileSync(to))) differ.push(name)
  } else {
    copyFileSync(from, to)
  }
}

if (flag === '--check') {
  if (differ.length > 0) {
    console.error(`differ from the masters: ${differ.join(', ')}`)
    process.exit(1)
  }
  console.log(`logo: ${FILES.length} files identical to the masters`)
} else {
  console.log(`logo: ${FILES.length} files copied to ${target}`)
}
