const { getDefaultConfig } = require('expo/metro-config')
const { withUniwindConfig } = require('uniwind/metro') // make sure this import exists
const path = require('path')

/** @type {import('expo/metro-config').MetroConfig} */
const config = getDefaultConfig(__dirname)

// Apply uniwind modifications before exporting
const uniwindConfig = withUniwindConfig(config, {
  // relative path to your global.css file
  cssEntryFile: './src/global.css',
  // optional: path to typings
  dtsFile: './src/uniwind-types.d.ts',
})

// A build for people (LUNKO_DEVICE_TOOLS=0) carries no device check tools (owner rule B-09): the tool
// routes are not crawled, so expo-router never sees them, and `*.people.ts(x)` files replace the
// modules that link to the tools (src/features/dev/dev-gate.people.tsx).
const PEOPLE_BUILD = process.env.LUNKO_DEVICE_TOOLS?.trim() === '0'
if (PEOPLE_BUILD) {
  const toolRoutes = [
    /^(?!.*node_modules).*[\\/]src[\\/]app[\\/]tools[\\/].*$/,
    /^(?!.*node_modules).*[\\/]src[\\/]app[\\/]settings[\\/]cluster\.tsx$/,
  ]
  const blockList = uniwindConfig.resolver.blockList
  uniwindConfig.resolver.blockList = [
    ...(Array.isArray(blockList) ? blockList : blockList ? [blockList] : []),
    ...toolRoutes,
  ]
  uniwindConfig.resolver.sourceExts = ['people.tsx', 'people.ts', ...uniwindConfig.resolver.sourceExts]
}

// The optional module in modules/practice-vault (LUNKO_PQ=1, off by default) is a build flag too. Without
// it Metro never crawls that package or its two routes, and src/features/practice-vault-gate/gate.tsx
// keeps its door in Money closed; with it `*.pq.ts(x)` files win (gate.pq.tsx opens the door).
const PQ_BUILD = process.env.LUNKO_PQ?.trim() === '1'
if (PQ_BUILD) {
  uniwindConfig.resolver.sourceExts = ['pq.tsx', 'pq.ts', ...uniwindConfig.resolver.sourceExts]
} else {
  const vaultFiles = [
    /^(?!.*node_modules).*[\\/]modules[\\/]practice-vault[\\/].*$/,
    /^(?!.*node_modules).*[\\/]src[\\/]app[\\/]\(wallet\)[\\/]practice-vault[\\/].*$/,
    /^(?!.*node_modules).*[\\/]src[\\/]features[\\/]practice-vault-gate[\\/].*\.pq\.tsx?$/,
  ]
  const blockList = uniwindConfig.resolver.blockList
  uniwindConfig.resolver.blockList = [
    ...(Array.isArray(blockList) ? blockList : blockList ? [blockList] : []),
    ...vaultFiles,
  ]
}

// Cache transforms per project; the machine-wide Metro cache can serve stale transforms from other projects.
// Each kind of build keeps its own cache.
const cacheName = ['metro', PEOPLE_BUILD ? 'people' : null, PQ_BUILD ? 'pq' : null].filter(Boolean).join('-')
uniwindConfig.cacheStores = ({ FileStore }) => [
  new FileStore({ root: path.join(__dirname, 'node_modules', '.cache', cacheName) }),
]

module.exports = uniwindConfig
