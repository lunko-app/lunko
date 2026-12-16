import { describe, expect, it } from '@jest/globals'
import { randomBytes } from 'node:crypto'

import { deviceSubject } from '@/features/account/util/device-subject'

// Edge's own function, read at run time: the app's type check does not follow the server's imports.
// eslint-disable-next-line @typescript-eslint/no-require-imports
const edge = require('../../../../server/edge/src/auth') as { keySubject(publicKey: Buffer): string }

describe('the name Edge gives a device key', () => {
  it('is Edge’s own, for any key', () => {
    for (let round = 0; round < 50; round += 1) {
      const key = randomBytes(32)
      expect(deviceSubject(key.toString('hex'))).toBe(edge.keySubject(key))
    }
  })
})
