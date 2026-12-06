import Constants from 'expo-constants'
import Ionicons from '@expo/vector-icons/Ionicons'
import { Link } from 'expo-router'
import type { Href } from 'expo-router'
import type { ComponentProps } from 'react'
import { Card } from 'heroui-native/card'
import { Pressable, Text, View } from 'react-native'

import { DEVICE_TOOLS } from '@/core/config'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'
import { ShellUiThemeSwitcher } from '@/features/shell/ui/shell-ui-theme-switcher'
import packageJson from '../../../package.json'

export function SettingsFeatureEntry() {
  const appName = Constants.expoConfig?.name ?? 'App'
  const appVersion = packageJson.version

  return (
    <ShellUiPage contentClassName="flex-1 justify-between gap-0">
      <View className="gap-6">
        <SettingsLink
          description="Translation by Google, market data and the demo bot."
          href="/settings/about"
          icon="information-circle-outline"
          title="About"
        />
        {/* Network switching is a device check tool: it stays out of a build for other people. */}
        {DEVICE_TOOLS ? (
          <SettingsLink
            description="Device checks only: which network the app and the wallet use."
            href="/settings/cluster"
            icon="server-outline"
            title="Network"
          />
        ) : null}
        <ShellUiThemeSwitcher />
      </View>
      <Text className="w-full py-3 text-center text-muted">{`${appName} v${appVersion}`}</Text>
    </ShellUiPage>
  )
}

function SettingsLink({
  description,
  href,
  icon,
  title,
}: {
  description: string
  href: Href
  icon: ComponentProps<typeof Ionicons>['name']
  title: string
}) {
  const { tintColor } = useTheme()
  return (
    <Link asChild href={href}>
      <Pressable accessibilityRole="button">
        <Card className="gap-2 p-5">
          <View className="flex-row items-center gap-2">
            <Ionicons color={tintColor} name={icon} size={22} />
            <Card.Title className="flex-1 text-xl font-bold">{title}</Card.Title>
            <Ionicons color={tintColor} name="chevron-forward" size={18} />
          </View>
          <Card.Description className="leading-relaxed">{description}</Card.Description>
        </Card>
      </Pressable>
    </Link>
  )
}
