const { getDefaultConfig } = require('expo/metro-config')
const { withUniwindConfig } = require('uniwind/metro') // make sure this import exists
const path = require('path')

const { isPeopleBuild } = require('./plugins/store-build')

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname)

// Apply uniwind modifications before exporting
const uniwindConfig = withUniwindConfig(config, {
  // relative path to your global.css file
  cssEntryFile: './src/global.css',
  // optional: path to typings
  dtsFile: './src/uniwind-types.d.ts',
})

function appendBlockedPatterns(patterns) {
  const blockList = uniwindConfig.resolver.blockList
  uniwindConfig.resolver.blockList = [
    ...(Array.isArray(blockList) ? blockList : blockList ? [blockList] : []),
    ...patterns,
  ]
}

// A build for people (LUNKO_DEVICE_TOOLS=0, or the store's application id with no variable at all)
// carries no device check tools: the tool routes are not crawled, so expo-router never sees them, and
// `*.people.ts(x)` files replace the modules that link to the tools (src/features/dev/dev-gate.people.tsx).
// Gradle's bundle step inherits Gradle's environment, and a store project's Gradle run stops unless
// that environment names the store's id (plugins/with-pq-flag.js), so its bundle is always this kind.
const PEOPLE_BUILD = isPeopleBuild(process.env)
if (PEOPLE_BUILD) {
  appendBlockedPatterns([
    /^(?!.*node_modules).*[\\/]src[\\/]app[\\/]tools[\\/].*$/,
    /^(?!.*node_modules).*[\\/]src[\\/]app[\\/]settings[\\/]cluster\.tsx$/,
  ])
  uniwindConfig.resolver.sourceExts = ['people.tsx', 'people.ts', ...uniwindConfig.resolver.sourceExts]
}

// Vault ("Safe" / Squads Smart Account) module gate (LUNKO_SAFE=1, off by default).
const SAFE_BUILD = process.env.LUNKO_SAFE?.trim() === '1'
if (SAFE_BUILD) {
  uniwindConfig.resolver.sourceExts = ['safe.tsx', 'safe.ts', ...uniwindConfig.resolver.sourceExts]
} else {
  appendBlockedPatterns([/^(?!.*node_modules).*[\\/]src[\\/].*\.safe\.tsx?$/])
}

// Desktop & browser-extension companion surface gate (LUNKO_DESKTOP=1 or LUNKO_FLAVOR=desktop).
const DESKTOP_BUILD =
  process.env.LUNKO_DESKTOP?.trim() === '1' || process.env.LUNKO_FLAVOR?.trim().toLowerCase() === 'desktop'
if (DESKTOP_BUILD) {
  uniwindConfig.resolver.sourceExts = ['desktop.tsx', 'desktop.ts', ...uniwindConfig.resolver.sourceExts]
} else {
  appendBlockedPatterns([/^(?!.*node_modules).*[\\/]src[\\/].*\.desktop\.tsx?$/])
}

// The optional module in modules/practice-vault (LUNKO_PQ=1, off by default) is a build flag too. Without
// it Metro never crawls that package or its two routes, and src/features/practice-vault-gate/gate.tsx
// keeps its door in Money closed; with it `*.pq.ts(x)` files win (gate.pq.tsx opens the door).
const PQ_BUILD = process.env.LUNKO_PQ?.trim() === '1'
if (PQ_BUILD) {
  uniwindConfig.resolver.sourceExts = ['pq.tsx', 'pq.ts', ...uniwindConfig.resolver.sourceExts]
} else {
  appendBlockedPatterns([
    /^(?!.*node_modules).*[\\/]modules[\\/]practice-vault[\\/].*$/,
    /^(?!.*node_modules).*[\\/]src[\\/]app[\\/]\(wallet\)[\\/]practice-vault[\\/].*$/,
    /^(?!.*node_modules).*[\\/]src[\\/]features[\\/]practice-vault-gate[\\/].*\.pq\.tsx?$/,
  ])
}

// Cache transforms per project; the machine-wide Metro cache can serve stale transforms from other projects.
// Each kind of build keeps its own cache.
const FLAVOR_TAG = process.env.LUNKO_FLAVOR?.trim().toLowerCase()
const cacheName = [
  'metro',
  FLAVOR_TAG && FLAVOR_TAG !== 'seeker' ? FLAVOR_TAG : null,
  PEOPLE_BUILD ? 'people' : null,
  SAFE_BUILD ? 'safe' : null,
  DESKTOP_BUILD ? 'desktop' : null,
  PQ_BUILD ? 'pq' : null,
]
  .filter(Boolean)
  .join('-')
uniwindConfig.cacheStores = ({ FileStore }) => [
  new FileStore({ root: path.join(__dirname, 'node_modules', '.cache', cacheName) }),
]

module.exports = uniwindConfig
