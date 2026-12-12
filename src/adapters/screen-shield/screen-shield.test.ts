import { describe, expect, it, jest } from '@jest/globals'

import {
  assertHonestScreenShieldClaim,
  createScreenShield,
  describeScreenShield,
  hasForbiddenScreenShieldClaim,
} from '@/adapters/screen-shield'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import { CATALOGS } from '@/i18n/catalogs'

describe('screen shield ("Nothing leaves", P-22 / T-183)', () => {
  it('describes honest per-OS capabilities and never claims external camera protection', () => {
    const androidOn = describeScreenShield('android', true)
    expect(androidOn).toEqual({
      active: true,
      externalCameraProtected: false,
      inAppCopyAndForwardDisabled: true,
      platform: 'android',
      systemCaptureProtected: true,
    })

    const iosOn = describeScreenShield('ios', true)
    expect(iosOn.inAppCopyAndForwardDisabled).toBe(true)
    expect(iosOn.systemCaptureProtected).toBe(false)
    expect(iosOn.externalCameraProtected).toBe(false)

    const webOn = describeScreenShield('web', true)
    expect(webOn.inAppCopyAndForwardDisabled).toBe(true)
    expect(webOn.systemCaptureProtected).toBe(false)
    expect(webOn.externalCameraProtected).toBe(false)

    const androidOff = describeScreenShield('android', false)
    expect(androidOff.inAppCopyAndForwardDisabled).toBe(false)
    expect(androidOff.systemCaptureProtected).toBe(false)
  })

  it('reference-counts active protected spaces before toggling native FLAG_SECURE', () => {
    const setFlagSecure = jest.fn()
    const shield = createScreenShield('android', { setFlagSecure })

    expect(shield.isActive()).toBe(false)
    shield.acquire('space:a')
    expect(shield.isActive()).toBe(true)
    expect(setFlagSecure).toHaveBeenCalledTimes(1)
    expect(setFlagSecure).toHaveBeenLastCalledWith(true)

    shield.acquire('space:b')
    expect(setFlagSecure).toHaveBeenCalledTimes(1)

    shield.release('space:a')
    expect(shield.isActive()).toBe(true)
    expect(setFlagSecure).toHaveBeenCalledTimes(1)

    shield.release('space:b')
    expect(shield.isActive()).toBe(false)
    expect(setFlagSecure).toHaveBeenCalledTimes(2)
    expect(setFlagSecure).toHaveBeenLastCalledWith(false)
  })

  it('rejects forbidden screenshot-blocking over-claims from CLAIMS.md §2', () => {
    expect(hasForbiddenScreenShieldClaim('Ми блокуємо скріншоти у чаті')).toBe(true)
    expect(hasForbiddenScreenShieldClaim('Скріншот неможливий')).toBe(true)
    expect(hasForbiddenScreenShieldClaim('Screenshots are blocked on every phone')).toBe(true)
    expect(hasForbiddenScreenShieldClaim('Camera-proof protection')).toBe(true)
    expect(() => assertHonestScreenShieldClaim('Нічого не витече з екрана')).toThrow()

    for (const lang of ['en', 'uk'] as const) {
      assertHonestScreenShieldClaim(SPACES_COPY[lang].nothingLeaves.androidBody)
      assertHonestScreenShieldClaim(SPACES_COPY[lang].nothingLeaves.otherOsBody)
      assertHonestScreenShieldClaim(SPACES_COPY[lang].nothingLeaves.copyDisabledNotice)
    }

    for (const catalog of Object.values(CATALOGS)) {
      assertHonestScreenShieldClaim(catalog.spaces.nothingLeaves.androidBody)
      assertHonestScreenShieldClaim(catalog.spaces.nothingLeaves.otherOsBody)
      assertHonestScreenShieldClaim(catalog.spaces.nothingLeaves.copyDisabledNotice)
    }
  })
})
