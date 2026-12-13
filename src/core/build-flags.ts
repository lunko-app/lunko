import Constants from 'expo-constants'

// Build flags: one typed source for the build's target surface and optional capability modules. Every
// optional flag defaults to false in code. A build with the store's application id never has the device
// tools, whatever its inputs say.

export const BUILD_FLAVORS = ['seeker', 'play', 'ios', 'desktop'] as const
export type BuildFlavor = (typeof BUILD_FLAVORS)[number]

export interface BuildFlags {
  /** Target store or surface flavor. */
  readonly flavor: BuildFlavor
  /** Vault ("Safe" / Squads Smart Account) module gate. */
  readonly safe: boolean
  /** Optional devnet post-quantum practice vault gate; never in a store build. */
  readonly pq: boolean
  /** Desktop & browser-extension companion surface gate. */
  readonly desktop: boolean
  /** Internal device check screens behind developer mode; false in builds for people and in every store build. */
  readonly deviceTools: boolean
  /**
   * Community preview: sample spaces and channels, the voice room and the Moments strip. They are
   * samples, not a working feature, so a build shows them only when it asks for them.
   */
  readonly community: boolean
}

export interface RawBuildFlagsInput {
  readonly community?: unknown
  readonly flavor?: unknown
  readonly safe?: unknown
  readonly pq?: unknown
  readonly desktop?: unknown
  readonly deviceTools?: unknown
  readonly androidPackage?: unknown
}

const STORE_PACKAGE = 'app.lunko'

function isBuildFlavor(value: unknown): value is BuildFlavor {
  return typeof value === 'string' && (BUILD_FLAVORS as readonly string[]).includes(value)
}

function parseBooleanFlag(value: unknown, fallback: boolean): boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'string') {
    const trimmed = value.trim()
    if (trimmed === '1' || trimmed === 'true') return true
    if (trimmed === '0' || trimmed === 'false') return false
  }
  return fallback
}

/**
 * Resolves and validates build flags from `app.config.ts` `extra.buildFlags` or raw environment values.
 * With the store application id `app.lunko`, `pq` is refused and `deviceTools` and `community` are
 * always false; the `desktop` surface implies the `'desktop'` flavor when no explicit flavor overrides it.
 */
export function resolveBuildFlags(input: RawBuildFlagsInput = {}): BuildFlags {
  const desktop = parseBooleanFlag(input.desktop, false)
  const safe = parseBooleanFlag(input.safe, false)
  const pq = parseBooleanFlag(input.pq, false)
  const pkg = typeof input.androidPackage === 'string' ? input.androidPackage.trim() : undefined
  const store = pkg === STORE_PACKAGE
  const deviceTools = store ? false : parseBooleanFlag(input.deviceTools, true)
  // The community screens are samples: a store build never shows them (app.config.ts refuses the flag).
  const community = store ? false : parseBooleanFlag(input.community, false)

  const rawFlavor = typeof input.flavor === 'string' ? input.flavor.trim().toLowerCase() : undefined
  let flavor: BuildFlavor
  if (rawFlavor && rawFlavor.length > 0) {
    if (!isBuildFlavor(rawFlavor)) {
      throw new Error(`Invalid build flavor "${String(input.flavor)}". Expected one of: ${BUILD_FLAVORS.join(', ')}.`)
    }
    flavor = rawFlavor
  } else {
    flavor = desktop ? 'desktop' : 'seeker'
  }

  const normalizedDesktop = desktop || flavor === 'desktop'
  if (pq && store) {
    throw new Error(
      `LUNKO_PQ=1 cannot go into a store build: ${STORE_PACKAGE} is the store's application id. Build the optional module with the development id.`,
    )
  }

  return Object.freeze({
    community,
    desktop: normalizedDesktop,
    deviceTools,
    flavor,
    pq,
    safe,
  })
}

interface ExtraWithBuildFlags {
  buildFlags?: Partial<BuildFlags>
  deviceTools?: boolean
}

function readRuntimeBuildFlags(): BuildFlags {
  const extra = (Constants.expoConfig?.extra ?? {}) as ExtraWithBuildFlags
  const fromExtra = extra.buildFlags
  return resolveBuildFlags({
    androidPackage: Constants.expoConfig?.android?.package,
    community: fromExtra?.community ?? process.env.LUNKO_COMMUNITY,
    desktop: fromExtra?.desktop ?? process.env.LUNKO_DESKTOP,
    deviceTools: fromExtra?.deviceTools ?? extra.deviceTools ?? process.env.LUNKO_DEVICE_TOOLS?.trim() !== '0',
    flavor: fromExtra?.flavor ?? process.env.LUNKO_FLAVOR,
    pq: fromExtra?.pq ?? process.env.LUNKO_PQ,
    safe: fromExtra?.safe ?? process.env.LUNKO_SAFE,
  })
}

export const BUILD_FLAGS: BuildFlags = readRuntimeBuildFlags()
