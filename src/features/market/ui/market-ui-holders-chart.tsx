import { useMemo, useState } from 'react'
import { View } from 'react-native'
import Svg, { Defs, LinearGradient, Path, Stop } from 'react-native-svg'

import type { HoldersPoint } from '@/features/market/data-access/token-details'
import { chartPaths, thinPoints } from '@/features/market/util/holders-chart'
import { usePalette } from '@/ui/look'

const HEIGHT = 64
const MAX_POINTS = 120

/** A small line of the number of holders over time; the words next to it carry the meaning. */
export function MarketUiHoldersChart({
  accessibilityLabel,
  dimmed = false,
  points,
}: {
  accessibilityLabel: string
  dimmed?: boolean
  points: HoldersPoint[]
}) {
  const palette = usePalette()
  const [width, setWidth] = useState(0)
  const paths = useMemo(() => chartPaths(thinPoints(points, MAX_POINTS), width, HEIGHT), [points, width])

  return (
    <View
      accessibilityLabel={accessibilityLabel}
      accessibilityRole="image"
      accessible
      onLayout={(event) => setWidth(Math.round(event.nativeEvent.layout.width))}
      style={{ height: HEIGHT, opacity: dimmed ? 0.5 : 1 }}
    >
      {paths ? (
        <Svg height={HEIGHT} width={width}>
          <Defs>
            <LinearGradient id="holders-area" x1="0" x2="0" y1="0" y2="1">
              <Stop offset="0" stopColor={palette.accent} stopOpacity={0.22} />
              <Stop offset="1" stopColor={palette.accent} stopOpacity={0} />
            </LinearGradient>
          </Defs>
          <Path d={paths.area} fill="url(#holders-area)" />
          <Path
            d={paths.line}
            fill="none"
            stroke={palette.accent}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth={2.5}
          />
        </Svg>
      ) : null}
    </View>
  )
}
