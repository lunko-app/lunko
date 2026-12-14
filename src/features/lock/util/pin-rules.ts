// The rules a LUNKO PIN follows before it is ever stored: exactly six digits, not easy to guess, and a
// duress PIN far enough from the PIN that a slip of the finger never wipes the phone.

export const PIN_LENGTH = 6

/** Exactly six digits, nothing else. */
export function isPinShape(pin: string): boolean {
  return new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin)
}

function digits(pin: string): number[] {
  return Array.from(pin, (char) => Number(char))
}

function isRun(values: number[], step: 1 | -1): boolean {
  return values.every((value, index) => index === 0 || value === values[index - 1] + step)
}

function repeatsEvery(pin: string, size: number): boolean {
  const unit = pin.slice(0, size)
  return unit.repeat(pin.length / size) === pin
}

/**
 * A PIN anyone would try first: one digit six times, a run up or down (123456, 654321), or a repeated pair
 * or triple (121212, 123123). Six identical digits repeat a pair too; the checks overlap on purpose.
 */
export function isTooSimple(pin: string): boolean {
  if (!isPinShape(pin)) return true
  const values = digits(pin)
  return isRun(values, 1) || isRun(values, -1) || repeatsEvery(pin, 1) || repeatsEvery(pin, 2) || repeatsEvery(pin, 3)
}

/**
 * A duress PIN one could type by accident instead of the PIN: the same PIN, one digit different, or two
 * neighbouring digits swapped.
 */
export function isTooClose(duress: string, pin: string): boolean {
  if (duress.length !== pin.length) return false
  const differ: number[] = []
  for (let index = 0; index < pin.length; index += 1) {
    if (duress[index] !== pin[index]) differ.push(index)
  }
  if (differ.length <= 1) return true
  if (differ.length !== 2) return false
  const [first, second] = differ
  return second === first + 1 && duress[first] === pin[second] && duress[second] === pin[first]
}
