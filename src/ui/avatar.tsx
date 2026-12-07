import { StyleSheet, View } from 'react-native'

import { type AccentName, alpha, usePalette } from '@/ui/look'
import { Txt } from '@/ui/text'

// A letter avatar (B-04): one or two letters on a soft accent tint. The colour comes from a stable
// seed, so a person or an asset keeps its colour on every screen; it never carries meaning.

const AVATAR_ACCENTS: readonly AccentName[] = ['iris', 'pulse', 'lime', 'sun', 'amber', 'coral', 'quiet']

export function accentForSeed(seed: string): AccentName {
  let hash = 0
  for (let i = 0; i < seed.length; i += 1) hash = (hash * 31 + seed.charCodeAt(i)) | 0
  return AVATAR_ACCENTS[Math.abs(hash) % AVATAR_ACCENTS.length]
}

/** The first letter of the first two words: "Olena Koval" → "OK", "bonk" → "B". */
export function initials(name: string, max = 2): string {
  const words = name
    .replace(/^@/, '')
    .split(/[\s._-]+/)
    .filter(Boolean)
  const letters = words.slice(0, max).map((word) => Array.from(word)[0] ?? '')
  return letters.join('').toLocaleUpperCase() || '?'
}

export function Avatar({
  accent,
  label,
  ring = false,
  seed,
  size = 44,
}: {
  accent?: AccentName
  /** The letters to show: `initials(name)` for a person, the ticker's first letter for an asset. */
  label: string
  /** A thin ring in the theme's accent: the chat with Lunko's server bot, the chosen item. */
  ring?: boolean
  seed: string
  size?: number
}) {
  const palette = usePalette()
  const tone = palette.accents[accent ?? accentForSeed(seed)]
  const fontSize = Math.round(size * (label.length > 1 ? 0.36 : 0.42))
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.avatar,
        {
          backgroundColor: tone.tint,
          borderColor: ring ? palette.accent : alpha(tone.fill, palette.dark ? 0.35 : 0.28),
          borderRadius: size / 2,
          borderWidth: ring ? 2 : 1,
          height: size,
          width: size,
        },
      ]}
    >
      <Txt
        color={tone.text}
        style={{ fontSize, letterSpacing: 0, lineHeight: Math.round(fontSize * 1.2) }}
        variant="bodyStrong"
      >
        {label}
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  avatar: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
})
