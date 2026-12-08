import { encodeQR } from 'qr'
import { useMemo } from 'react'
import Svg, { Path, Rect } from 'react-native-svg'

import { TOKENS } from '@/ui/tokens.generated'

// A QR code drawn on the phone (the `qr` library, no network). Always dark modules on a light
// field with a quiet zone of four modules, whatever the theme: cameras read that best.

const QUIET_ZONE = 4
const INK = TOKENS.color.daylight.text.primary
const FIELD = TOKENS.color.daylight.bg.surface

/** The dark modules of `value` as one SVG path in module units, quiet zone included, and the width in modules. */
export function qrPath(value: string): { d: string; modules: number } {
  const rows = encodeQR(value, 'raw', { border: QUIET_ZONE, ecc: 'medium' })
  let d = ''
  rows.forEach((row, y) => {
    let x = 0
    while (x < row.length) {
      if (!row[x]) {
        x += 1
        continue
      }
      let end = x
      while (end < row.length && row[end]) end += 1
      d += `M${x} ${y}h${end - x}v1h${x - end}z`
      x = end
    }
  })
  return { d, modules: rows.length }
}

export function QrCode({
  accessibilityLabel,
  size,
  value,
}: {
  accessibilityLabel: string
  size: number
  value: string
}) {
  const { d, modules } = useMemo(() => qrPath(value), [value])
  return (
    <Svg
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="image"
      height={size}
      viewBox={`0 0 ${modules} ${modules}`}
      width={size}
    >
      <Rect fill={FIELD} height={modules} width={modules} x={0} y={0} />
      <Path d={d} fill={INK} />
    </Svg>
  )
}
