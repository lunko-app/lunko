import { useStore } from '@nanostores/react'
import { Button } from 'heroui-native/button'
import { Card } from 'heroui-native/card'
import { useShareIntentContext } from 'expo-share-intent'
import { useEffect, useState } from 'react'
import { Image, Text, View } from 'react-native'

import { $shareReceivedAt, appRunningMs } from '@/features/share/data-access/share-timing'
import { ShellUiPage } from '@/features/shell/ui/shell-ui-page'

/**
 * Device check: "Share" from Telegram, X and the gallery reaches LUNKO. Shows what arrived
 * and how long the app took to show it.
 */
export function ShareFeatureSpike() {
  const { error, hasShareIntent, resetShareIntent, shareIntent } = useShareIntentContext()
  const receivedAt = useStore($shareReceivedAt)
  const [shownAfterMs, setShownAfterMs] = useState<number | null>(null)
  const runningMs = receivedAt === null ? null : appRunningMs(receivedAt)

  useEffect(() => {
    if (!hasShareIntent || receivedAt === null) return
    // The next frame is when the screen with the shared content is on the display.
    const frame = requestAnimationFrame(() => {
      const shownAfter = Math.round(performance.now() - receivedAt)
      const running = appRunningMs(receivedAt)
      setShownAfterMs(shownAfter)
      console.log(
        `[S-4] share ${shareIntent.type ?? 'unknown'}: screen shown ${shownAfter} ms after the share arrived` +
          (running === null ? '' : `; the app had been running ${running} ms`),
      )
    })
    return () => cancelAnimationFrame(frame)
  }, [hasShareIntent, receivedAt, shareIntent.type])

  return (
    <ShellUiPage>
      <Card className="gap-3 p-4">
        <Card.Body className="gap-3">
          <View className="gap-1">
            <Card.Title className="text-xl font-bold">Shared with LUNKO</Card.Title>
            <Card.Description className="leading-relaxed">
              {hasShareIntent
                ? 'This arrived from another app.'
                : 'In Telegram, X or the gallery, tap Share and choose LUNKO.'}
            </Card.Description>
          </View>
          {error ? <Text className="text-sm text-red-600">{error}</Text> : null}
          {hasShareIntent ? (
            <View className="gap-2">
              <Text className="text-xs text-neutral-500 dark:text-neutral-400">
                Type {shareIntent.type ?? 'unknown'}
                {shownAfterMs !== null ? ` · shown ${shownAfterMs} ms after arrival` : ''}
                {runningMs !== null ? ` · app running ${runningMs} ms` : ''}
              </Text>
              {shareIntent.webUrl ? (
                <Text className="text-base text-blue-600" numberOfLines={3}>
                  {shareIntent.webUrl}
                </Text>
              ) : null}
              {shareIntent.text && shareIntent.text !== shareIntent.webUrl ? (
                <Text className="text-base text-neutral-900 dark:text-white" numberOfLines={8}>
                  {shareIntent.text}
                </Text>
              ) : null}
              {shareIntent.files?.map((file) => (
                <View className="gap-1" key={file.path}>
                  {file.mimeType.startsWith('image/') ? (
                    <Image
                      accessibilityLabel={file.fileName}
                      className="h-56 w-full rounded-2xl bg-neutral-100"
                      resizeMode="contain"
                      source={{ uri: file.path.startsWith('file://') ? file.path : `file://${file.path}` }}
                    />
                  ) : null}
                  <Text className="text-xs text-neutral-500 dark:text-neutral-400">
                    {file.fileName} · {file.mimeType}
                    {file.width && file.height ? ` · ${file.width}×${file.height}` : ''}
                    {file.size ? ` · ${Math.round(file.size / 1024)} KB` : ''}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          {hasShareIntent ? (
            <Button
              variant="outline"
              onPress={() => {
                resetShareIntent()
                $shareReceivedAt.set(null)
                setShownAfterMs(null)
              }}
            >
              Clear
            </Button>
          ) : null}
        </Card.Body>
      </Card>
    </ShellUiPage>
  )
}
