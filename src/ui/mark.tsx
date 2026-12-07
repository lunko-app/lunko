import Svg, { Path } from 'react-native-svg'

import { usePalette } from '@/ui/look'
import { MARK_PATHS, MARK_VIEWBOX } from '@/ui/mark.generated'

/** The monochrome "Chat-Coil" mark (B-01): for small places such as the Lunko tab. */
export function LunkoMark({ color, size = 24 }: { color?: string; size?: number }) {
  const palette = usePalette()
  return (
    <Svg
      accessibilityElementsHidden
      height={size}
      importantForAccessibility="no-hide-descendants"
      viewBox={MARK_VIEWBOX}
      width={size}
    >
      {MARK_PATHS.map((d) => (
        <Path d={d} fill={color ?? palette.text} fillRule="evenodd" key={d.slice(0, 24)} />
      ))}
    </Svg>
  )
}
