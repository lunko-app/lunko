import { type BaseChoice, setBase, useLook, useSystemBackground } from '@/ui/look'
import { fontFamily } from '@/ui/text'

// The older screens read their colours here. They now come from the LUNKO palette (B-02, B-08),
// so every screen shares one base and the person's theme colour.

export type Theme = 'dark' | 'light' | 'system'
export type ThemeOption = { label: string; name: Theme }

const themes: ThemeOption[] = [
  { label: 'Dark', name: 'dark' },
  { label: 'Light', name: 'light' },
  { label: 'System', name: 'system' },
]

export interface UseThemeResult {
  activeTheme: Theme
  backgroundColor: string
  foregroundColor: string
  iconColor: { default: string; selected: string }
  indicatorColor: string
  isDark: boolean
  isLight: boolean
  mutedColor: string
  navigationHeaderOptions: {
    contentStyle: { backgroundColor: string }
    headerShadowVisible: false
    headerStyle: { backgroundColor: string }
    headerTitleAlign: 'left'
    headerTintColor: string
    headerTitleStyle: { color: string; fontFamily: string }
  }
  theme: 'dark' | 'light'
  themes: ThemeOption[]
  tintColor: string
}

const TO_BASE: Record<Theme, BaseChoice> = { dark: 'twilight', light: 'daylight', system: 'system' }
const FROM_BASE: Record<BaseChoice, Theme> = { daylight: 'light', system: 'system', twilight: 'dark' }

export function setTheme(theme: Theme) {
  setBase(TO_BASE[theme])
}

export function useTheme(): UseThemeResult {
  const { choice, palette } = useLook()
  useSystemBackground(palette)
  const isDark = palette.dark

  return {
    activeTheme: FROM_BASE[choice.base],
    backgroundColor: palette.canvas,
    foregroundColor: palette.text,
    iconColor: { default: palette.text2, selected: palette.accentText },
    indicatorColor: palette.accentTint,
    isDark,
    isLight: !isDark,
    mutedColor: palette.text2,
    navigationHeaderOptions: {
      contentStyle: { backgroundColor: palette.canvas },
      headerShadowVisible: false,
      headerStyle: { backgroundColor: palette.canvas },
      headerTitleAlign: 'left',
      headerTintColor: palette.accentText,
      headerTitleStyle: { color: palette.text, fontFamily: fontFamily(700) },
    },
    theme: isDark ? 'dark' : 'light',
    themes,
    tintColor: palette.accentText,
  }
}
