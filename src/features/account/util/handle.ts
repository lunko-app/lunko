/**
 * Handle rules, the same as the Lunko Edge registry (server/edge/src/names.ts): latin a–z, digits
 * and `_`, 4–20 characters, which keeps out look-alike letters. The app checks the format while
 * the person types, so they see what to change at once; only Edge says whether a handle is free.
 */

export const HANDLE_PATTERN = /^[a-z0-9_]{4,20}$/
export const HANDLE_MIN_LENGTH = 4
export const HANDLE_MAX_LENGTH = 20

export type HandleProblem = 'empty' | 'characters' | 'too_short' | 'too_long'

/** What the person typed, read the way Edge reads it: no spaces around, no leading @, lower case. */
export function normalizeHandle(input: string): string {
  return input.trim().replace(/^@/, '').toLowerCase()
}

/** Why a normalized handle can never be claimed, or null when its format is right. */
export function handleProblem(handle: string): HandleProblem | null {
  if (handle.length === 0) return 'empty'
  if (!/^[a-z0-9_]+$/.test(handle)) return 'characters'
  if (handle.length < HANDLE_MIN_LENGTH) return 'too_short'
  if (handle.length > HANDLE_MAX_LENGTH) return 'too_long'
  return null
}

/**
 * Variants of a taken handle for Edge to check: the handle with `_` and two digits, or with three
 * digits, shortened when needed so that every variant still fits the format.
 */
export function handleVariants(handle: string, count = 6, random: () => number = Math.random): string[] {
  const variants = new Set<string>()
  for (let attempt = 0; variants.size < count && attempt < count * 4; attempt += 1) {
    const digits = attempt % 2 === 0 ? 2 : 3
    const joiner = digits === 2 ? '_' : ''
    const suffix = String(Math.floor(random() * 10 ** digits)).padStart(digits, '0')
    const base = handle.slice(0, HANDLE_MAX_LENGTH - joiner.length - suffix.length)
    const variant = `${base}${joiner}${suffix}`
    if (variant !== handle && HANDLE_PATTERN.test(variant)) variants.add(variant)
  }
  return [...variants]
}
