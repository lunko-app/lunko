import { describe, expect, it } from '@jest/globals'
import { decodeQR } from 'qr/decode.js'

import { inviteLink } from '@/features/chats/util/invite'
import { qrPath } from '@/ui/qr-code'

/** Paints the path's rectangles into an RGBA image, the way a screen shows it to a camera. */
function paint(value: string, scale = 6) {
  const { d, modules } = qrPath(value)
  const width = modules * scale
  const data = new Uint8ClampedArray(width * width * 4).fill(255)
  for (const match of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\d+z/g)) {
    const [x, y, run] = [Number(match[1]), Number(match[2]), Number(match[3])]
    for (let py = y * scale; py < (y + 1) * scale; py += 1) {
      for (let px = x * scale; px < (x + run) * scale; px += 1) {
        const at = (py * width + px) * 4
        data[at] = 0
        data[at + 1] = 0
        data[at + 2] = 0
      }
    }
  }
  return { data, height: width, width }
}

describe('QR code', () => {
  it('draws an invite that a camera reads back word for word', () => {
    const link = inviteLink({ code: '00ff11ee22dd33cc', handle: 'anna_k', inboxId: 'ab'.repeat(32) })

    expect(decodeQR(paint(link))).toBe(link)
  })

  it('draws every module of a run as one rectangle', () => {
    expect(qrPath('x').d).toMatch(/^(M\d+ \d+h\d+v1h-\d+z)+$/)
  })
})
