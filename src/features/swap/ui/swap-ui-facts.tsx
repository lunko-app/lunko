import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, { FadeIn } from 'react-native-reanimated'

import { type PayUiFact, PayUiFacts } from '@/features/pay/ui/pay-ui-parts'
import { Icon } from '@/ui/icon'
import { motion, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Txt } from '@/ui/text'

// The facts under the swap cards, kept short. On the screen: what the swap costs, and one quiet line that the swap
// is public, which also opens the details. The details hold the rest and stay folded, unless this order's own
// figures deserve a look (`openAtFirst`); the person's own tap always wins.

export function SwapUiFacts({
  details,
  detailsLabel,
  openAtFirst,
  publicLine,
  publicShort,
  shown,
  stockSteps,
}: {
  details: PayUiFact[]
  detailsLabel: string
  openAtFirst: boolean
  publicLine: string
  publicShort: string
  shown: PayUiFact[]
  stockSteps: string | null
}) {
  const palette = usePalette()
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? openAtFirst

  return (
    <View style={styles.block}>
      {shown.map((row) => (
        <View key={row.label} style={styles.row}>
          <View style={styles.label}>
            <Txt tone="secondary" variant="subhead">
              {row.label}
            </Txt>
            {row.info ? <InfoButton body={row.info.body} size={16} title={row.info.title} /> : null}
          </View>
          <Txt align="right" style={styles.flex} tabular variant="subhead" weight={600}>
            {row.value}
          </Txt>
        </View>
      ))}

      <Pressable
        accessibilityLabel={`${publicShort}. ${detailsLabel}`}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        hitSlop={6}
        onPress={() => setChosen(!open)}
        style={({ pressed }) => [styles.row, styles.toggle, pressed ? styles.pressed : null]}
      >
        <Icon color={palette.text2} name="eye" size={16} />
        <Txt style={styles.flex} tone="secondary" variant="footnote">
          {publicShort}
        </Txt>
        <Txt tone="secondary" variant="subhead" weight={600}>
          {detailsLabel}
        </Txt>
        <Icon color={palette.text3} name={open ? 'caret-up' : 'caret-down'} size={16} />
      </Pressable>

      {open ? (
        <Animated.View entering={FadeIn.duration(motion.duration.fast)} style={styles.details}>
          <PayUiFacts rows={details} />
          <Txt tone="tertiary" variant="footnote">
            {publicLine}
          </Txt>
          {stockSteps ? (
            <Txt tone="tertiary" variant="footnote">
              {stockSteps}
            </Txt>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  block: { gap: space[2] },
  details: { gap: space[2] },
  flex: { flex: 1 },
  label: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
  pressed: { opacity: 0.6 },
  row: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  toggle: { minHeight: 44 },
})
