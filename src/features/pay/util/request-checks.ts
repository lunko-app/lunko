// The checks before a Verified Request can be paid, in the order of FINANCE «Перевірений запит:
// що перевіряємо до підпису». Each failure has its state and its sentence; colour never carries
// the meaning alone (P-07). Check 3 (the Seeker badge) is not a failure, and check 7 (sanctions
// screening) waits for a provider, so neither appears here.

export type CheckState = 'quiet' | 'caution' | 'danger'

export interface RequestCheckInput {
  handle: string
  recipient: string
  /** The recipient's wallet signed every field of the request. */
  proofValid: boolean
  /** Edge's answer to "is this address bound to @handle": null while it could not be asked. */
  bound: boolean | null
  /** The `.skr` name the request carries, if any. */
  requestSkr: string | undefined
  /** The primary `.skr` name of @handle's wallet as Edge resolves it now; undefined while unknown. */
  currentSkr: string | null | undefined
  paidBefore: boolean
  /** Addresses this phone paid before. */
  known: readonly string[]
  expired: boolean
}

export interface RequestProblem {
  check: 'proof' | 'bound' | 'unchecked' | 'skr' | 'first' | 'lookalike' | 'expired'
  state: CheckState
  text: string
  /** True when the Pay button stays locked. */
  blocks: boolean
}

const STATE_ORDER: Record<CheckState, number> = { caution: 1, danger: 2, quiet: 0 }

/**
 * True when `candidate` imitates `known`: the same first and last four characters, the part a
 * person compares, but another address (address poisoning).
 */
export function looksLike(candidate: string, known: string): boolean {
  return candidate !== known && candidate.slice(0, 4) === known.slice(0, 4) && candidate.slice(-4) === known.slice(-4)
}

export function checkRequest(input: RequestCheckInput): RequestProblem[] {
  const name = `@${input.handle}`
  const problems: RequestProblem[] = []
  if (input.expired) {
    problems.push({ blocks: true, check: 'expired', state: 'quiet', text: 'This request has expired.' })
  }
  if (!input.proofValid) {
    problems.push({ blocks: true, check: 'proof', state: 'danger', text: `This request is not signed by ${name}.` })
  }
  if (input.bound === false) {
    problems.push({ blocks: true, check: 'bound', state: 'danger', text: `This address does not belong to ${name}.` })
  } else if (input.bound === null) {
    problems.push({
      blocks: true,
      check: 'unchecked',
      state: 'caution',
      text: `Could not check that this address belongs to ${name}. Try again in a moment.`,
    })
  }
  if (input.requestSkr && input.currentSkr !== undefined && input.currentSkr !== input.requestSkr) {
    problems.push({
      blocks: false,
      check: 'skr',
      state: 'caution',
      text: `The name ${input.requestSkr} changed owner.`,
    })
  }
  if (input.known.some((known) => looksLike(input.recipient, known))) {
    problems.push({
      blocks: true,
      check: 'lookalike',
      state: 'danger',
      text: 'This address looks like another one in your history.',
    })
  }
  if (!input.paidBefore) {
    problems.push({
      blocks: false,
      check: 'first',
      state: 'caution',
      text: `You have not sent money to ${name} before.`,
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
