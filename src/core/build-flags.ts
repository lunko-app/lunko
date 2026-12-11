import Constants from 'expo-constants'

// Build flags (DECISIONS A-15, A-14, A-20, W-13): one typed source for the build's target surface and
// optional capability modules. Every optional flag defaults to false in code.

export const BUILD_FLAVORS = ['seeker', 'play', 'ios', 'desktop'] as const
export type BuildFlavor = (typeof BUILD_FLAVORS)[number]

export interface BuildFlags {
  /** Target store or surface flavor (A-15, A-19, A-20). */
  readonly flavor: BuildFlavor
  /** Vault ("Safe" / Squads Smart Account) module gate (W-13). */
  readonly safe: boolean
  /** Optional devnet post-quantum practice vault gate (A-14, C-121); never in a store build. */
  readonly pq: boolean
  /** Desktop & browser-extension companion surface gate (A-20, C-118, C-127). */
  readonly desktop: boolean
  /** Internal device check screens behind developer mode; false in builds for people (B-09). */
  readonly deviceTools: boolean
}

export interface RawBuildFlagsInput {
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
 * Enforces A-14 / C-131 (`pq` never ships with the store application id `app.lunko`) and A-20
 * (`desktop` surface implies `'desktop'` flavor when no explicit flavor overrides it).
 */
export function resolveBuildFlags(input: RawBuildFlagsInput = {}): BuildFlags {
  const desktop = parseBooleanFlag(input.desktop, false)
  const safe = parseBooleanFlag(input.safe, false)
  const pq = parseBooleanFlag(input.pq, false)
  const deviceTools = parseBooleanFlag(input.deviceTools, true)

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
  const pkg = typeof input.androidPackage === 'string' ? input.androidPackage.trim() : undefined
  if (pq && pkg === STORE_PACKAGE) {
    throw new Error(
      `LUNKO_PQ=1 cannot go into a store build: ${STORE_PACKAGE} is the store's application id. Build the optional module with app.lunko.dev.`,
    )
  }

  return Object.freeze({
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
    desktop: fromExtra?.desktop ?? process.env.LUNKO_DESKTOP,
    deviceTools: fromExtra?.deviceTools ?? extra.deviceTools ?? process.env.LUNKO_DEVICE_TOOLS?.trim() !== '0',
    flavor: fromExtra?.flavor ?? process.env.LUNKO_FLAVOR,
    pq: fromExtra?.pq ?? process.env.LUNKO_PQ,
    safe: fromExtra?.safe ?? process.env.LUNKO_SAFE,
  })
}

export const BUILD_FLAGS: BuildFlags = readRuntimeBuildFlags()
