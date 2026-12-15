import { type CheckWords, PAY_COPY } from '@/features/pay/pay-copy'

// The checks before a Verified Request can be paid, in a fixed order. Each failure has its state and its sentence;
// colour never carries
// the meaning alone. Check 3 (the Seeker badge) is not a failure, and check 7 (sanctions
// screening) waits for a provider, so neither appears here.

export type CheckState = 'quiet' | 'caution' | 'danger'

export interface RequestCheckInput {
  handle: string
  recipient: string
  /** The recipient's wallet signed every field of the request. */
  proofValid: boolean
  /** Edge's answer to "is this address bound to @handle": null while it could not be asked. */
  bound: boolean | null
  /** Edge could not be asked because the phone could not reach it: the sentence names the missing internet. */
  offline?: boolean
  /** The `.skr` name the request carries, if any. */
  requestSkr: string | undefined
  /** The primary `.skr` name of @handle's wallet as Edge resolves it now; undefined while unknown. */
  currentSkr: string | null | undefined
  paidBefore: boolean
  /** Addresses this phone paid before. */
  known: readonly string[]
  /** The address this phone last paid the @name at, remembered on the phone; null before a first payment. */
  paidAt?: string | null
  expired: boolean
}

export interface RequestProblem {
  check: 'proof' | 'bound' | 'unchecked' | 'skr' | 'first' | 'changed' | 'lookalike' | 'expired'
  state: CheckState
  text: string
  /** True when the Pay button stays locked. */
  blocks: boolean
}

const STATE_ORDER: Record<CheckState, number> = { caution: 1, danger: 2, quiet: 0 }

/**
 * True when `candidate` imitates `known` (address poisoning): another address, compared in full, that shares the first
 * or the last four characters, the parts a wallet or a list shows of an address.
 */
export function looksLike(candidate: string, known: string): boolean {
  return candidate !== known && (candidate.slice(0, 4) === known.slice(0, 4) || candidate.slice(-4) === known.slice(-4))
}

/** The sentences come in the reader's language; English when none is given. */
export function checkRequest(input: RequestCheckInput, words: CheckWords = PAY_COPY.en.checks): RequestProblem[] {
  const name = `@${input.handle}`
  const problems: RequestProblem[] = []
  if (input.expired) {
    problems.push({ blocks: true, check: 'expired', state: 'quiet', text: words.expired })
  }
  if (!input.proofValid) {
    problems.push({ blocks: true, check: 'proof', state: 'danger', text: words.proof(name) })
  }
  if (input.bound === false) {
    problems.push({ blocks: true, check: 'bound', state: 'danger', text: words.bound(name) })
  } else if (input.bound === null) {
    problems.push({
      blocks: true,
      check: 'unchecked',
      state: 'caution',
      text: input.offline ? words.offline(name) : words.unchecked(name),
    })
  }
  if (input.requestSkr && input.currentSkr !== undefined && input.currentSkr !== input.requestSkr) {
    problems.push({
      blocks: false,
      check: 'skr',
      state: 'caution',
      text: words.skr(input.requestSkr),
    })
  }
  if (input.known.some((known) => looksLike(input.recipient, known))) {
    problems.push({
      blocks: true,
      check: 'lookalike',
      state: 'danger',
      text: words.lookalike,
    })
  }
  // Edge can say an address is bound to the @name; the phone still remembers where it paid that @name before.
  const changed = Boolean(input.paidAt) && input.paidAt !== input.recipient
  if (changed) {
    problems.push({
      blocks: false,
      check: 'changed',
      state: 'caution',
      text: words.changed(name),
    })
  }
  if (!input.paidBefore && !changed) {
    problems.push({
      blocks: false,
      check: 'first',
      state: 'caution',
      text: words.first(name),
    })
  }
  return problems
}

/** The strongest state among the problems, or null when every check passed. */
export function strongestState(problems: readonly RequestProblem[]): CheckState | null {
  return problems.reduce<CheckState | null>(
    (strongest, problem) =>
      strongest === null || STATE_ORDER[problem.state] > STATE_ORDER[strongest] ? problem.state : strongest,
    null,
  )
}
