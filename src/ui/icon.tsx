import Svg, { Path } from 'react-native-svg'

import { ICON_PATHS, type IconName } from '@/ui/icons.generated'
import { usePalette } from '@/ui/look'

export type { IconName } from '@/ui/icons.generated'

/**
 * A Phosphor icon (B-04): the bold outline, or the fill weight for a selected state. Icons are
 * decoration next to words; give an accessibility label only when the icon stands alone.
 */
export function Icon({
  accessibilityLabel,
  color,
  filled = false,
  name,
  size = 24,
}: {
  accessibilityLabel?: string
  color?: string
  filled?: boolean
  name: IconName
  size?: number
}) {
  const palette = usePalette()
  const paths = ICON_PATHS[name][filled ? 'fill' : 'bold']
  return (
    <Svg
      accessibilityElementsHidden={!accessibilityLabel}
      accessibilityLabel={accessibilityLabel}
      accessible={Boolean(accessibilityLabel)}
      height={size}
      importantForAccessibility={accessibilityLabel ? 'yes' : 'no-hide-descendants'}
      viewBox="0 0 256 256"
      width={size}
    >
      {paths.map((d) => (
        <Path d={d} fill={color ?? palette.text} key={d.slice(0, 24)} />
      ))}
    </Svg>
  )
}
