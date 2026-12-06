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

// Cache transforms per project; the machine-wide Metro cache can serve stale transforms from other projects.
// The two kinds of build keep separate caches.
uniwindConfig.cacheStores = ({ FileStore }) => [
  new FileStore({ root: path.join(__dirname, 'node_modules', '.cache', PEOPLE_BUILD ? 'metro-people' : 'metro') }),
]

module.exports = uniwindConfig
