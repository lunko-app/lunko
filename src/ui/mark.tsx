import Svg, { Circle, Path } from 'react-native-svg'

import { usePalette } from '@/ui/look'
import { MARK_PATHS, MARK_VIEWBOX } from '@/ui/mark.generated'
import { TOKENS } from '@/ui/tokens.generated'

const COLOR_BODY_PATH = MARK_PATHS[0].replace(/\s*M 331\.89 180\.89[^]*$/, '')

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

/**
 * The two-colour "Chat-Coil" mark (B-01, C-100): body in the surface contrast colour and the eye in
 * brand Lime (`TOKENS.color.brand.lime`), never recoloured by user themes.
 */
export function LunkoColorMark({ bodyColor, size = 20 }: { bodyColor?: string; size?: number }) {
  const palette = usePalette()
  const fill = bodyColor ?? palette.text
  return (
    <Svg
      accessibilityElementsHidden
      height={size}
      importantForAccessibility="no-hide-descendants"
      viewBox={MARK_VIEWBOX}
      width={size}
    >
      <Path d={COLOR_BODY_PATH} fill={fill} fillRule="evenodd" />
      <Circle cx={353.89} cy={180.89} fill={TOKENS.color.brand.lime} r={22} />
    </Svg>
  )
}
