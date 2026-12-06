import Constants from 'expo-constants'
import { Text, View } from 'react-native'

import { DevSecretTaps, DevSettingsLinks } from '@/features/dev/dev-gate'
import { SettingsUiLink } from '@/features/settings/ui/settings-ui-link'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { ShellUiThemeSwitcher } from '@/features/shell/ui/shell-ui-theme-switcher'

export function SettingsFeatureEntry() {
  const appName = Constants.expoConfig?.name ?? 'LUNKO'
  // The app's own version (app.config), not the package manifest's.
  const appVersion = Constants.expoConfig?.version ?? ''

  return (
    <ShellUiPage contentClassName="flex-1 justify-between gap-0">
      <View className="gap-6">
        <SettingsUiLink
          description="Translation, market data and the demo bot."
          href="/settings/about"
          icon="information-circle-outline"
          title="About"
        />
        <DevSettingsLinks />
        <ShellUiThemeSwitcher />
      </View>
      <DevSecretTaps>
        <Text className="w-full py-3 text-center text-muted">{`${appName} ${appVersion}`.trim()}</Text>
      </DevSecretTaps>
    </ShellUiPage>
  )
}
