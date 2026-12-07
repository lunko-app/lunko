import { fontFamily } from '@/ui/text'
import { type Palette, type } from '@/ui/look'

// Header options for a stack inside a tab: the canvas colour, no hairline, Onest titles and the
// theme's accent on the back arrow.

export function stackOptions(palette: Palette) {
  return {
    contentStyle: { backgroundColor: palette.canvas },
    headerShadowVisible: false,
    headerStyle: { backgroundColor: palette.canvas },
    headerTintColor: palette.accentText,
    headerTitleAlign: 'left' as const,
    headerTitleStyle: {
      color: palette.text,
      fontFamily: fontFamily(type.title3.weight),
      fontSize: type.title3.size,
    },
  }
}
