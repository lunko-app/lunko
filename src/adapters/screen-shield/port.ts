// Screen Shield Port ("Нічого не виходить", DECISIONS P-22, C-108; T-183; CLAIMS.md §2 line 38):
// Controls in-app export/copy/forward suppression and OS screen-capture protection where supported,
// while strictly enforcing LUNKO's honesty rule: never claim screenshots are impossible or blocked
// against another camera.

export type ScreenShieldPlatform = 'android' | 'ios' | 'web'

export interface ScreenShieldCapabilities {
  readonly platform: ScreenShieldPlatform
  readonly active: boolean
  /** Selecting, copying, forwarding and sharing inside LUNKO are turned off while active. */
  readonly inAppCopyAndForwardDisabled: boolean
  /** System screenshots/screen recording receive an empty frame on Android (`FLAG_SECURE`). */
  readonly systemCaptureProtected: boolean
  /** Another camera pointed at the screen can never be prevented (`CLAIMS.md` §2). */
  readonly externalCameraProtected: false
}

/**
 * Banned over-claims (`CLAIMS.md` §2 line 38):
 * Never tell people that screenshots are impossible, blocked everywhere, or camera-proof.
 */
const FORBIDDEN_SHIELD_CLAIM_PATTERNS: readonly RegExp[] = [
  /блокуємо\s+скріншот/i,
  /скріншот[и]?\s+неможлив/i,
  /неможливо\s+сфотографувати/i,
  /захист\s+від\s+камери/i,
  /нічого\s+не\s+витече/i,
  /screenshots?\s+(?:are\s+)?(?:blocked|impossible)/i,
  /impossible\s+to\s+screenshot/i,
  /camera[-\s]?proof/i,
  /nothing\s+can\s+leak/i,
]

export function hasForbiddenScreenShieldClaim(text: string): boolean {
  return FORBIDDEN_SHIELD_CLAIM_PATTERNS.some((pattern) => pattern.test(text))
}

export function assertHonestScreenShieldClaim(text: string): void {
  if (hasForbiddenScreenShieldClaim(text)) {
    throw new Error(`Forbidden over-claim in Screen Shield copy (CLAIMS.md §2): "${text}"`)
  }
}

export function describeScreenShield(platform: ScreenShieldPlatform, active: boolean): ScreenShieldCapabilities {
  return Object.freeze({
    active,
    externalCameraProtected: false,
    inAppCopyAndForwardDisabled: active,
    platform,
    systemCaptureProtected: active && platform === 'android',
  })
}

export interface ScreenShieldPort {
  getCapabilities(active: boolean): ScreenShieldCapabilities
  acquire(tag: string): void
  release(tag: string): void
  isActive(): boolean
}
