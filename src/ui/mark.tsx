import Svg, { Path } from 'react-native-svg'

import { usePalette } from '@/ui/look'
import { MARK_PATHS, MARK_VIEWBOX } from '@/ui/mark.generated'

/**
 * The "Chat-Coil" mark in one colour (B-01): its eye stays as a shape, a closed part of the one path that
 * `evenodd` fills again. For small places such as the Lunko tab. It is painted with the text colour,
 * never with a theme's accent, because a theme never recolours the logo; `quiet` gives the secondary
 * text colour of a tab that is not selected.
 */
export function LunkoMark({ quiet = false, size = 24 }: { quiet?: boolean; size?: number }) {
  const palette = usePalette()
  const color = quiet ? palette.text2 : palette.text
  return (
    <Svg
      accessibilityElementsHidden
      height={size}
      importantForAccessibility="no-hide-descendants"
      viewBox={MARK_VIEWBOX}
      width={size}
    >
      {MARK_PATHS.map((d) => (
        <Path d={d} fill={color} fillRule="evenodd" key={d.slice(0, 24)} />
      ))}
    </Svg>
  )
}
