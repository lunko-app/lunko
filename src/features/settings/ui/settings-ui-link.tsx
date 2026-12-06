import Ionicons from '@expo/vector-icons/Ionicons'
import { Link } from 'expo-router'
import type { Href } from 'expo-router'
import { Card } from 'heroui-native/card'
import type { ComponentProps } from 'react'
import { Pressable, View } from 'react-native'

import { useTheme } from '@/features/shell/data-access/use-theme'

export function SettingsUiLink({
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
