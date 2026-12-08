import { describe, expect, it } from '@jest/globals'

import { PAY_COPY } from '@/features/pay/pay-copy'

import { checkRequest, looksLike, type RequestCheckInput, strongestState } from './request-checks'

const RECIPIENT = 'J9X2VCoCdxtF19mMvD6DDyUBd4e451dHCD97VFSSFeCh'

const clean: RequestCheckInput = {
  bound: true,
  currentSkr: undefined,
  expired: false,
  handle: 'olena_k',
  known: [],
  paidBefore: true,
  proofValid: true,
  recipient: RECIPIENT,
  requestSkr: undefined,
}

const checks = (overrides: Partial<RequestCheckInput>) => checkRequest({ ...clean, ...overrides })

describe('Verified Request checks (FINANCE 1–8)', () => {
  it('passes a signed request to a bound address that this phone paid before', () => {
    expect(checks({})).toEqual([])
    expect(strongestState(checks({}))).toBeNull()
  })

  it('blocks an address that is not bound to the name, with the reason in text', () => {
    const [problem] = checks({ bound: false })
    expect(problem).toMatchObject({ blocks: true, state: 'danger', text: 'This address does not belong to @olena_k.' })
  })

  it('blocks while the binding could not be checked', () => {
    expect(checks({ bound: null })[0]).toMatchObject({ blocks: true, check: 'unchecked', state: 'caution' })
  })

  // Seeker, 08.12 (TC-11): offline, the request said "try again in a minute" without naming the cause.
  it('names the missing internet and what to do when the phone is offline', () => {
    expect(checks({ bound: null, offline: true })[0]).toMatchObject({
      blocks: true,
      check: 'unchecked',
      text: 'No internet, so the address of @olena_k could not be checked. Check your connection and try again.',
    })
    expect(checkRequest({ ...clean, bound: null, offline: true }, PAY_COPY.uk.checks)[0]?.text).toBe(
      'Немає інтернету, тож адресу @olena_k не перевірено. Перевір з’єднання й спробуй ще раз.',
    )
    // Edge answered with an error: the phone is online, so the sentence keeps "try again in a moment".
    expect(checks({ bound: null, offline: false })[0]?.text).toBe(
      'Could not check that this address belongs to @olena_k. Try again in a moment.',
    )
  })

  it('blocks a request whose signature does not match', () => {
    expect(checks({ proofValid: false })[0]).toMatchObject({ blocks: true, check: 'proof', state: 'danger' })
  })

  it('warns, without blocking, when the .skr name moved to another wallet', () => {
    expect(checks({ currentSkr: 'olena.skr', requestSkr: 'olena.skr' })).toEqual([])
    expect(checks({ currentSkr: null, requestSkr: 'olena.skr' })[0]).toMatchObject({
      blocks: false,
      state: 'caution',
      text: 'The name olena.skr changed owner.',
    })
  })

  it('asks for an extra step before the first payment to a person', () => {
    expect(checks({ paidBefore: false })[0]).toMatchObject({ blocks: false, check: 'first', state: 'caution' })
  })

  it('blocks a look-alike of an address paid before', () => {
    const poisoned = `${RECIPIENT.slice(0, 4)}${'1'.repeat(36)}${RECIPIENT.slice(-4)}`
    expect(looksLike(poisoned, RECIPIENT)).toBe(true)
    expect(looksLike(RECIPIENT, RECIPIENT)).toBe(false)
    const problems = checks({ known: [RECIPIENT], recipient: poisoned })
    expect(problems.map((problem) => problem.check)).toContain('lookalike')
    expect(strongestState(problems)).toBe('danger')
  })

  it('shows an expired request quietly and locks it', () => {
    expect(checks({ expired: true })[0]).toMatchObject({
      blocks: true,
      state: 'quiet',
      text: 'This request has expired.',
    })
  })
})
