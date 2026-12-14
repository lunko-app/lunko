// What kind of build the environment asks for, read the same way by app.config.ts (prebuild and the
// config Gradle's bundle step loads) and by metro.config.js (the bundle itself).
//
// A build with the store's application id is a build for people whatever else the environment says:
// no device tools, no developer mode, no microphone. Nobody has to remember LUNKO_DEVICE_TOOLS=0 for
// it. Settings that only make sense on a developer's desk stop such a build instead of slipping in.

/** The application id of a build for a store (dApp Store, Google Play), the same for good. */
const STORE_PACKAGE = 'app.lunko'

const trimmed = (value) => (typeof value === 'string' ? value.trim() : '')

/** Whether `value` is the store's application id. */
function isStorePackage(value) {
  return trimmed(value) === STORE_PACKAGE
}

/**
 * Whether the bundle leaves the device tools out: asked for with LUNKO_DEVICE_TOOLS=0, or implied by
 * the store's application id.
 */
function isPeopleBuild(env = process.env) {
  return trimmed(env.LUNKO_DEVICE_TOOLS) === '0' || isStorePackage(env.LUNKO_ANDROID_PACKAGE)
}

/** The addresses a store build talks to: each must be https when it is set at all. */
const HTTPS_ADDRESSES = ['LUNKO_EDGE_URL', 'LUNKO_XMTP_URL', 'LUNKO_IDENTITY_URI']

/**
 * Why this environment cannot make a store build: an empty list when it can, or when the
 * application id is not the store's (other ids build as they always did).
 */
function storeBuildProblems(env = process.env) {
  if (!isStorePackage(env.LUNKO_ANDROID_PACKAGE)) return []
  const problems = []
  if (trimmed(env.LUNKO_DEVICE_TOOLS) === '1') {
    problems.push('LUNKO_DEVICE_TOOLS=1 cannot go into a store build: a store build carries no device tools.')
  }
  if (trimmed(env.LUNKO_LOCAL_CLEARTEXT) === '1') {
    problems.push('LUNKO_LOCAL_CLEARTEXT=1 cannot go into a store build: it allows plain HTTP to this phone.')
  }
  if (trimmed(env.LUNKO_PQ) === '1') {
    problems.push(
      `LUNKO_PQ=1 cannot go into a store build: ${STORE_PACKAGE} is the store's application id. ` +
        'Build the optional module with app.lunko.dev.',
    )
  }
  if (trimmed(env.LUNKO_COMMUNITY) === '1') {
    problems.push(
      'LUNKO_COMMUNITY=1 cannot go into a store build: the community screens are samples, not a working feature yet.',
    )
  }
  // The computer's app has a route tree of its own (src/desktop/app): LUNKO_DESKTOP=1 or LUNKO_FLAVOR=desktop
  // switches app.config.ts and metro.config.js to it. A store build is the phone's app, so it carries no
  // desktop setting at all; only an empty value or 0 passes.
  const desktop = trimmed(env.LUNKO_DESKTOP)
  if (desktop !== '' && desktop !== '0') {
    problems.push(
      `LUNKO_DESKTOP=${desktop} cannot go into a store build: it builds the computer's app, not the phone's.`,
    )
  }
  if (trimmed(env.LUNKO_FLAVOR).toLowerCase() === 'desktop') {
    problems.push("LUNKO_FLAVOR=desktop cannot go into a store build: it builds the computer's app, not the phone's.")
  }
  if (trimmed(env.LUNKO_MARKET_EDGE_URL) !== '') {
    problems.push('LUNKO_MARKET_EDGE_URL cannot go into a store build: it is for development only.')
  }
  // Expo reads .env files too, so a line left in one on the build machine counts like any other.
  if (trimmed(env.LUNKO_XMTP_TEST_BOT) !== '') {
    problems.push('LUNKO_XMTP_TEST_BOT cannot go into a store build: it names a development test bot.')
  }
  if (trimmed(env.LUNKO_MIA_INBOX) !== '') {
    problems.push('LUNKO_MIA_INBOX cannot go into a store build: a store build talks to Mia on our hosted server.')
  }
  for (const name of HTTPS_ADDRESSES) {
    const value = trimmed(env[name])
    if (value === '') continue
    let protocol = ''
    try {
      protocol = new URL(value).protocol
    } catch {
      protocol = 'none'
    }
    if (protocol !== 'https:') problems.push(`${name} must be an https address in a store build.`)
  }
  return problems
}

/** Stops the config when the environment cannot make a store build; does nothing otherwise. */
function assertStoreBuild(env = process.env) {
  const problems = storeBuildProblems(env)
  if (problems.length > 0) throw new Error(problems.join(' '))
}

module.exports = { STORE_PACKAGE, assertStoreBuild, isPeopleBuild, isStorePackage, storeBuildProblems }
