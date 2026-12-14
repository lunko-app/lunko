// What the app asks before the wallet opens. The lock registers here (the adapter knows nothing of it): before
// every signature the person unlocks, and every trip to the wallet app is announced, so the return from the
// wallet does not lock LUNKO again. With nothing registered every signature goes ahead.

export interface WalletGuard {
  /** Before a signature: true once the person unlocked, false when they cancelled. */
  beforeSign(): Promise<boolean>
  /** Right before the wallet app opens (connect or sign). */
  beforeTrip(): void
}

let guard: WalletGuard = { beforeSign: async () => true, beforeTrip: () => undefined }

export function setWalletGuard(next: WalletGuard): void {
  guard = next
}

/** The person cancelled the unlock before signing. Code -3 is the wallet's own «request declined», so every
 *  screen treats it as the person saying no, calmly and without a retry. */
export class SignCancelled extends Error {
  readonly code = -3
  constructor() {
    super('The person cancelled before signing')
    this.name = 'SignCancelled'
  }
}

/** Asks the lock before a signature; throws `SignCancelled` when the person cancelled. */
export async function passSignGuard(): Promise<void> {
  if (!(await guard.beforeSign())) throw new SignCancelled()
  guard.beforeTrip()
}

/** Announces a trip to the wallet app that signs nothing (connecting). */
export function announceWalletTrip(): void {
  guard.beforeTrip()
}
