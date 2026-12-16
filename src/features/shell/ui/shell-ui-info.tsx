import Ionicons from '@expo/vector-icons/Ionicons'
import { useStore } from '@nanostores/react'
import { Button } from 'heroui-native/button'
import { useState } from 'react'
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'

import { openExternal } from '@/core/open-external'
import { useTheme } from '@/features/shell/data-access/use-theme'
import { useCopy } from '@/i18n/language'
import { KIT_COPY } from '@/ui/kit-copy'
import { $screenLocked } from '@/ui/screen-locked'

export interface ShellUiInfoRow {
  label: string
  value: string
}

export interface ShellUiInfoLink {
  label: string
  url: string
}

/**
 * An (i) button. The explanation a screen needs lives one tap away instead of on the screen:
 * a short title, a sentence, and if needed a value to copy or a link.
 */
export function ShellUiInfo({
  accessibilityLabel = 'More information',
  body,
  link,
  rows,
  title,
}: {
  accessibilityLabel?: string
  body?: string
  link?: ShellUiInfoLink
  rows?: ShellUiInfoRow[]
  title: string
}) {
  const [open, setOpen] = useState(false)
  const { mutedColor } = useTheme()
  const screenLocked = useStore($screenLocked)
  const kit = useCopy(KIT_COPY)
  const close = () => setOpen(false)

  return (
    <>
      <Pressable
        accessibilityLabel={accessibilityLabel}
        accessibilityRole="button"
        hitSlop={12}
        onPress={() => setOpen(true)}
      >
        <Ionicons color={mutedColor} name="information-circle-outline" size={18} />
      </Pressable>
      <Modal
        animationType="fade"
        onRequestClose={close}
        statusBarTranslucent
        transparent
        visible={open && !screenLocked}
      >
        <View className="flex-1 items-center justify-center px-6">
          <Pressable
            accessibilityLabel={kit.close}
            className="bg-black/50"
            onPress={close}
            style={StyleSheet.absoluteFill}
          />
          <View className="w-full max-w-sm gap-3 rounded-2xl bg-white p-5 dark:bg-neutral-900">
            <Text className="text-lg font-bold text-neutral-900 dark:text-white">{title}</Text>
            {body ? <Text className="text-sm leading-5 text-neutral-700 dark:text-neutral-300">{body}</Text> : null}
            {rows?.map((row) => (
              <View className="gap-0.5" key={row.label}>
                <Text className="text-xs text-neutral-500 dark:text-neutral-400">{row.label}</Text>
                <Text className="text-sm font-medium text-neutral-900 dark:text-white" selectable>
                  {row.value}
                </Text>
              </View>
            ))}
            {link ? (
              <Pressable accessibilityRole="link" hitSlop={6} onPress={() => void openExternal(link.url)}>
                <Text className="text-sm text-sky-700 underline dark:text-sky-300">{link.label}</Text>
              </Pressable>
            ) : null}
            <Button onPress={close} variant="secondary">
              {kit.ok}
            </Button>
          </View>
        </View>
      </Modal>
    </>
  )
}
