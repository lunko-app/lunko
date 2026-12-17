import { useStore } from '@nanostores/react'
import { useEffect, useState } from 'react'
import { ActivityIndicator, Platform, StyleSheet, View } from 'react-native'

import { useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Toggle } from '@/ui/controls'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { InfoButton, Sheet } from '@/ui/sheet'
import { Txt } from '@/ui/text'
import { $notifications, chooseNotifications, syncNotifications } from './notification-controller'
import { NOTIFICATION_COPY } from './notification-copy'

export function NotificationRow() {
  const [asking, setAsking] = useState(false)
  const view = useStore($notifications)
  const copy = useCopy(NOTIFICATION_COPY)
  const palette = usePalette()
  useEffect(() => {
    if (Platform.OS === 'android') void syncNotifications().catch(() => undefined)
  }, [])
  if (Platform.OS !== 'android') return null
  const toggle = (enabled: boolean) => {
    if (!enabled) {
      void chooseNotifications(false).catch(() => undefined)
      return
    }
    setAsking(true)
  }
  const confirm = () => {
    setAsking(false)
    void chooseNotifications(true).catch(() => undefined)
  }
  return (
    <>
      <Row
        leading={
          <View style={[styles.icon, { backgroundColor: view.on ? palette.accentTint : palette.sunken }]}>
            <Icon name="bell" size={20} color={view.on ? palette.accentText : palette.text2} />
          </View>
        }
        title={copy.title}
        titleLines={2}
        titleAccessory={<InfoButton title={copy.title} body={copy.info} size={16} />}
        subtitle={view.problem ? copy[view.problem] : undefined}
        subtitleLines={0}
        subtitleColor={view.problem ? palette.semantic.warning.fg : undefined}
        trailing={
          view.busy ? (
            <ActivityIndicator accessibilityLabel={copy.title} color={palette.accentText} />
          ) : (
            <Toggle accessibilityLabel={copy.title} onChange={toggle} value={view.on} />
          )
        }
      />
      <Sheet open={asking} onClose={() => setAsking(false)} title={copy.ask}>
        <View style={styles.sheet}>
          <Txt tone="secondary">{copy.info}</Txt>
          <Button disabled={view.busy} icon="bell" onPress={confirm}>
            {copy.enable}
          </Button>
          <Button kind="secondary" onPress={() => setAsking(false)}>
            {copy.cancel}
          </Button>
        </View>
      </Sheet>
    </>
  )
}

const styles = StyleSheet.create({
  sheet: { gap: space[3] },
  icon: { alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm, width: 40, height: 40 },
})
