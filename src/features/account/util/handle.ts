/**
 * Handle rules, the same as the Lunko Edge registry (server/edge/src/names.ts). Every handle is latin
 * a–z, digits and `_`, 4–20 characters, which keeps out look-alike letters (HANDLE_PATTERN, as on
 * Edge: a handle claimed before the newer rules keeps working). A new handle also starts with a
 * letter, has no `__` and does not end with `_` (Edge's handleRule). The app checks the format while
 * the person types, so they see what to change at once; only Edge says whether a handle is free.
 */

/** Any handle Edge knows, those claimed before the newer rules included. */
export const HANDLE_PATTERN = /^[a-z0-9_]{4,20}$/
/** A handle that can be claimed now. */
export const NEW_HANDLE_PATTERN = /^(?!.*__)[a-z][a-z0-9_]{2,18}[a-z0-9]$/
export const HANDLE_MIN_LENGTH = 4
export const HANDLE_MAX_LENGTH = 20

export type HandleProblem = 'empty' | 'characters' | 'too_short' | 'too_long' | 'start' | 'double_underscore' | 'end'

/** What the person typed, read the way Edge reads it: no spaces around, no leading @, lower case. */
export function normalizeHandle(input: string): string {
  return input.trim().replace(/^@/, '').toLowerCase()
}

/** Why a normalized handle cannot be claimed now, or null when its format is right. */
export function handleProblem(handle: string): HandleProblem | null {
  if (handle.length === 0) return 'empty'
  if (!/^[a-z0-9_]+$/.test(handle)) return 'characters'
  if (handle.length < HANDLE_MIN_LENGTH) return 'too_short'
  if (handle.length > HANDLE_MAX_LENGTH) return 'too_long'
  if (!/^[a-z]/.test(handle)) return 'start'
  if (handle.includes('__')) return 'double_underscore'
  if (handle.endsWith('_')) return 'end'
  return null
}

/**
 * Why a typed handle cannot be anyone's, or null: any handle Edge knows passes, those claimed before the
 * newer rules included, so a search finds them too. The problem is one of the claim's, with its words.
 */
export function knownHandleProblem(handle: string): HandleProblem | null {
  if (HANDLE_PATTERN.test(handle)) return null
  return handleProblem(handle) ?? 'characters'
}

/** The problem behind a rule Edge names when it refuses a handle; null for a rule the app does not know. */
export function problemOfRule(rule: unknown, handle: string): HandleProblem | null {
  switch (rule) {
    case 'length':
      return handle.length < HANDLE_MIN_LENGTH ? 'too_short' : 'too_long'
    case 'characters':
    case 'start':
    case 'double_underscore':
    case 'end':
      return rule
    default:
      return null
  }
}

/**
 * Variants of a taken handle for Edge to check: the handle with `_` and two digits, or with three
 * digits, shortened when needed so that every variant can still be claimed.
 */
export function handleVariants(handle: string, count = 6, random: () => number = Math.random): string[] {
  const variants = new Set<string>()
  for (let attempt = 0; variants.size < count && attempt < count * 4; attempt += 1) {
    const digits = attempt % 2 === 0 ? 2 : 3
    const joiner = digits === 2 ? '_' : ''
    const suffix = String(Math.floor(random() * 10 ** digits)).padStart(digits, '0')
    const base = handle.slice(0, HANDLE_MAX_LENGTH - joiner.length - suffix.length)
    const variant = `${base}${joiner}${suffix}`
    if (variant !== handle && NEW_HANDLE_PATTERN.test(variant)) variants.add(variant)
  }
  return [...variants]
}
