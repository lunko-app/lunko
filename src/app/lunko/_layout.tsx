import { Stack } from 'expo-router/stack'

import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiHeaderTitle } from '@/features/shell/ui/shell-ui-page-header'

// The Lunko tab (P-03): the Lens now; the personal agent joins it later (P-18).
export default function LunkoLayout() {
  const { foregroundColor, navigationHeaderOptions, tintColor } = useTheme()

  return (
    <Stack screenOptions={{ gestureEnabled: true, ...navigationHeaderOptions }}>
      <Stack.Screen
        name="index"
        options={{
          headerTitle: () => (
            <ShellUiHeaderTitle
              foregroundColor={foregroundColor}
              icon="aperture-outline"
              tintColor={tintColor}
              title="Lens"
            />
          ),
          title: 'Lens',
        }}
      />
    </Stack>
  )
}
