import { useRouter } from 'expo-router'
import { StyleSheet } from 'react-native'

import { useResolvedBar } from '@/features/my-lunko/data-access/layout-store'
import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import { MyLunkoLiveSample } from '@/features/my-lunko/ui/my-lunko-live-sample'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useCopy } from '@/i18n/language'
import { space } from '@/ui/look'
import { Row } from '@/ui/row'
import { Card } from '@/ui/surface'

// The "My LUNKO" card inside the Menu tab (MY_LUNKO §13, §23):
// Shows a live miniature of the person's own theme, chat wallpaper and bar layout. One tap opens
// `/settings/my-lunko`, so changing a theme or layout from Menu is two taps total.

export function MyLunkoCard() {
  const router = useRouter()
  const settingsCopy = useCopy(SETTINGS_COPY)
  const myCopy = useCopy(MY_LUNKO_COPY)
  const resolved = useResolvedBar()

  return (
    <Card padded={false} style={styles.card}>
      <Row
        accessibilityHint={myCopy.menuCardHint}
        chevron
        leading={<MyLunkoLiveSample compact />}
        onPress={() => router.push('/settings/my-lunko')}
        subtitle={`${myCopy.menuCardHint} · ${myCopy.layouts[resolved.preset].title}`}
        subtitleLines={0}
        title={settingsCopy.myLunko}
        titleLines={2}
      />
    </Card>
  )
}

const styles = StyleSheet.create({
  card: {
    paddingHorizontal: space[4],
    paddingVertical: space[1],
  },
})
