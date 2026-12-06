// Wallet answers that mean the person closed the wallet or declined, as opposed to a failure.
// Mobile Wallet Adapter: -1 authorization declined, -3 request declined; the Android side
// reports a closed wallet as a cancelled association.

const DECLINED_CODES = new Set<unknown>([-1, -3, 'ERROR_ASSOCIATION_CANCELLED', 'ERROR_AUTHORIZATION_FAILED'])

function errorField(error: unknown, field: 'code' | 'message'): unknown {
  return error !== null && typeof error === 'object' && field in error
    ? (error as Record<string, unknown>)[field]
    : undefined
}

/** True when the wallet closed or the person declined, so the app says so calmly and does not retry. */
export function isWalletClosedByPerson(error: unknown): boolean {
  const code = errorField(error, 'code')
  if (DECLINED_CODES.has(code)) return true
  const text = [code, errorField(error, 'message'), typeof error === 'string' ? error : '']
    .map((part) => (typeof part === 'string' ? part : ''))
    .join(' ')
  return text.includes('CancellationException') || text.includes('Local association cancelled by user')
}
