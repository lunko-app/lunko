type Env = Record<string, string | undefined>

export const STORE_PACKAGE: 'app.lunko'
export function isStorePackage(value: unknown): boolean
export function isPeopleBuild(env?: Env): boolean
export function storeBuildProblems(env?: Env): string[]
export function assertStoreBuild(env?: Env): void
