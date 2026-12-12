import Svg, { Path } from 'react-native-svg'

import { ICON_PATHS, type IconName } from '@/ui/icons.generated'
import { customization, type IconStyle, useIconStyle, usePalette } from '@/ui/look'

export type { IconName } from '@/ui/icons.generated'

/**
 * A Phosphor icon (B-04, MY_LUNKO §31): Outline (`bold`), Filled (`fill`), or Duotone (`fill` at
 * `duotoneAlpha` under `bold`). Selected tabs and semantic badges pass `filled`, keeping their solid
 * silhouette; the 3-line Menu icon (`list`) always keeps its three strokes (MY_LUNKO §13). Inside
 * `<MoneyLookScope>`, icons always stay in their canonical default style (M-07).
 */
export function Icon({
  accessibilityLabel,
  color,
  filled = false,
  name,
  size = 24,
  styleMode,
}: {
  accessibilityLabel?: string
  color?: string
  filled?: boolean
  name: IconName
  size?: number
  styleMode?: IconStyle
}) {
  const palette = usePalette()
  const chosenStyle = useIconStyle()
  const paint = color ?? palette.text
  // Phosphor's filled `list` is a solid block rather than three lines (MY_LUNKO §13).
  const mode: IconStyle = name === 'list' ? 'outline' : filled ? 'filled' : (styleMode ?? chosenStyle)
  const entry = ICON_PATHS[name]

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
      {mode === 'duotone'
        ? entry.fill.map((d) => (
            <Path d={d} fill={paint} fillOpacity={customization.duotoneAlpha} key={`fill-${d.slice(0, 24)}`} />
          ))
        : null}
      {(mode === 'filled' ? entry.fill : entry.bold).map((d) => (
        <Path d={d} fill={paint} key={`fg-${d.slice(0, 24)}`} />
      ))}
    </Svg>
  )
}
