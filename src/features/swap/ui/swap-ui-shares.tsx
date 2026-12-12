import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated'

import { MarketUiSource } from '@/features/market/ui/market-ui-parts'
import type { FiatAmount } from '@/features/market/data-access/use-usd-rate'
import { SWAP_COPY } from '@/features/swap/swap-copy'
import { SHARES, type SwapShare } from '@/features/swap/util/swap-share'
import { approxFiat } from '@/i18n/currency'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { tapHaptic } from '@/ui/haptics'
import { KIT_COPY } from '@/ui/kit-copy'
import { alpha, motion, radius, space, usePalette, veil } from '@/ui/look'
import { InfoBody, InfoButton, Sheet } from '@/ui/sheet'
import { Txt } from '@/ui/text'

// The pay side's quiet parts (T-219): one small line — what the wallet holds and the amount in the
// person's currency (C-139) — and the shares of the balance. They replace text, never add it: the figure keeps
// its source and time under a tap, and why "All" is not the whole balance sits under (i).

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

/** "You have 2.4812 SOL (i)" on the left, "≈ $75.61" on the right; either side may be missing. */
export function SwapUiBalanceLine({
  have,
  overrideRightText,
  reserve,
  fiat,
  short,
}: {
  have: string | null
  /** Optional token readout ("≈ 0.5 SOL") shown in place of the fiat text when typing directly in fiat. */
  overrideRightText?: string | null
  /** The SOL kept for fees, as words: the (i) says why "All" leaves it. */
  reserve: string | null
  short: boolean
  fiat: FiatAmount | null
}) {
  const copy = useCopy(SWAP_COPY)
  if (!have && !fiat) return null
  return (
    <View style={styles.line}>
      <View style={styles.have}>
        {have ? (
          <Txt numberOfLines={1} style={styles.shrink} tabular tone={short ? 'primary' : 'tertiary'} variant="footnote">
            {have}
          </Txt>
        ) : null}
        {have && reserve ? <InfoButton body={copy.reserveBody(reserve)} size={16} title={copy.reserveTitle} /> : null}
      </View>
      {fiat ? <SwapUiFiat amount={fiat} overrideText={overrideRightText} /> : null}
    </View>
  )
}

/** "≈ $75.61", "≈ 69,80 €": an estimate the person looks at; a tap shows its time and source (C-08). */
export function SwapUiFiat({ amount, overrideText }: { amount: FiatAmount; overrideText?: string | null }) {
  const copy = useCopy(SWAP_COPY)
  const kit = useCopy(KIT_COPY)
  const lang = useUiLanguage()
  const [open, setOpen] = useState(false)
  const text = overrideText ?? approxFiat(amount.value, amount.currency, lang)
  return (
    <>
      <Pressable
        accessibilityHint={copy.fiatTitle}
        accessibilityLabel={text}
        accessibilityRole="button"
        hitSlop={10}
        onPress={() => setOpen(true)}
      >
        <Txt numberOfLines={1} tabular tone="tertiary" variant="footnote">
          {text}
        </Txt>
      </Pressable>
      <Sheet onClose={() => setOpen(false)} open={open} title={copy.fiatTitle}>
        <View style={styles.sheetBody}>
          <InfoBody body={copy.fiatBody} />
          <MarketUiSource asOf={amount.asOf} attribution={amount.attribution} />
        </View>
        <Button kind="secondary" onPress={() => setOpen(false)}>
          {kit.ok}
        </Button>
      </Sheet>
    </>
  )
}

/** 25 % · 50 % · 75 % · All: equal pills; the chosen one is lit until the amount is typed by hand. */
export function SwapUiShares({
  disabled,
  onSelect,
  selected,
}: {
  disabled: boolean
  onSelect: (share: SwapShare) => void
  selected: SwapShare | null
}) {
  const copy = useCopy(SWAP_COPY)
  return (
    <View style={styles.shares}>
      {SHARES.map((share) => (
        <ShareChip
          active={share === selected}
          disabled={disabled}
          key={share}
          label={share === 100 ? copy.all : copy.percent(share)}
          onPress={() => {
            tapHaptic()
            onSelect(share)
          }}
          spoken={share === 100 ? copy.all : copy.shareLabel(share)}
        />
      ))}
    </View>
  )
}

function ShareChip({
  active,
  disabled,
  label,
  onPress,
  spoken,
}: {
  active: boolean
  disabled: boolean
  label: string
  onPress: () => void
  spoken: string
}) {
  const palette = usePalette()
  const scale = useSharedValue(1)
  const pressStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.value }] }))
  return (
    <AnimatedPressable
      accessibilityLabel={spoken}
      accessibilityRole="button"
      accessibilityState={{ disabled, selected: active }}
      disabled={disabled}
      onPress={onPress}
      onPressIn={() => scale.set(withSpring(0.96, motion.spring.snappy))}
      onPressOut={() => scale.set(withSpring(1, motion.spring.snappy))}
      style={[
        styles.chip,
        { backgroundColor: palette.sunken, borderColor: 'transparent' },
        // A share picks a sum: it is lit in the money colour, which no theme changes (L-05).
        active
          ? {
              backgroundColor: palette.dark ? palette.raised : palette.surface,
              borderColor: palette.money,
              boxShadow: `0px 0px ${veil.edge.glowBlur / 2}px ${veil.edge.glowSpread / 2}px ${alpha(palette.money, veil.edge.glowAlpha)}`,
            }
          : null,
        disabled ? styles.disabled : null,
        pressStyle,
      ]}
    >
      <Txt numberOfLines={1} tabular tone={active ? 'primary' : 'secondary'} variant="subhead" weight={700}>
        {label}
      </Txt>
    </AnimatedPressable>
  )
}

const styles = StyleSheet.create({
  chip: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1.5,
    flex: 1,
    justifyContent: 'center',
    minHeight: 40,
    paddingHorizontal: space[1],
  },
  disabled: { opacity: 0.5 },
  have: { alignItems: 'center', flexDirection: 'row', flexShrink: 1, gap: space[1] },
  line: { alignItems: 'center', flexDirection: 'row', gap: space[2], justifyContent: 'space-between', minHeight: 24 },
  shares: { flexDirection: 'row', gap: space[2] },
  sheetBody: { gap: space[3] },
  shrink: { flexShrink: 1 },
})
