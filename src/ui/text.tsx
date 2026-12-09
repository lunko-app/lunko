import type { ReactNode } from 'react'
import { Text, type StyleProp, type TextProps, type TextStyle, useWindowDimensions } from 'react-native'

import { type Palette, type as typeScale, usePalette } from '@/ui/look'

// One typeface, Onest (B-04), in the weights of the type scale: never thinner than 500, headings
// 800, amounts and prices with tabular figures. Android loads one file per weight, so the weight
// picks the font file and fontWeight stays unset.

export type TextVariant = keyof typeof typeScale
export type TextTone = 'primary' | 'secondary' | 'tertiary' | 'accent' | 'inverse' | 'onAccent' | 'onMoney'

export const FONT_FILES = {
  'Onest-Medium': require('../../assets/fonts/Onest-Medium.ttf') as number,
  'Onest-SemiBold': require('../../assets/fonts/Onest-SemiBold.ttf') as number,
  'Onest-Bold': require('../../assets/fonts/Onest-Bold.ttf') as number,
  'Onest-ExtraBold': require('../../assets/fonts/Onest-ExtraBold.ttf') as number,
} as const

export function fontFamily(weight: number): keyof typeof FONT_FILES {
  if (weight >= 800) return 'Onest-ExtraBold'
  if (weight >= 700) return 'Onest-Bold'
  if (weight >= 600) return 'Onest-SemiBold'
  return 'Onest-Medium'
}

export function textStyle(variant: TextVariant, weight?: number): TextStyle {
  const scale = typeScale[variant]
  return {
    fontFamily: fontFamily(weight ?? scale.weight),
    fontSize: scale.size,
    letterSpacing: scale.letterSpacing,
    lineHeight: scale.lineHeight,
  }
}

function toneColor(palette: Palette, tone: TextTone): string {
  switch (tone) {
    case 'secondary':
      return palette.text2
    case 'tertiary':
      return palette.text3
    case 'accent':
      return palette.accentText
    case 'inverse':
      return palette.inverse
    case 'onAccent':
      return palette.onAccent
    case 'onMoney':
      return palette.onMoney
    default:
      return palette.text
  }
}

export interface TxtProps extends Omit<TextProps, 'style'> {
  variant?: TextVariant
  tone?: TextTone
  /** An explicit colour from the palette (state, risk, market), when the tone does not fit. */
  color?: string
  /** Overrides the variant's weight: 500, 600, 700 or 800. */
  weight?: 500 | 600 | 700 | 800
  /** Tabular figures for amounts, prices, times and addresses. */
  tabular?: boolean
  align?: TextStyle['textAlign']
  style?: StyleProp<TextStyle>
  children?: ReactNode
}

export function Txt({ align, color, style, tabular, tone = 'primary', variant = 'body', weight, ...rest }: TxtProps) {
  const palette = usePalette()
  const numeric = tabular || variant === 'amount'
  return (
    <Text
      maxFontSizeMultiplier={2}
      {...rest}
      style={[
        textStyle(variant, weight),
        { color: color ?? toneColor(palette, tone) },
        numeric ? { fontVariant: ['tabular-nums'] } : null,
        align ? { textAlign: align } : null,
        style,
      ]}
    />
  )
}

/** Text set larger than 115 % in the phone's settings: a line that is cut at the normal size may wrap. */
export const LARGE_TEXT_SCALE = 1.15

export function useLargeText(): boolean {
  return useWindowDimensions().fontScale >= LARGE_TEXT_SCALE
}
