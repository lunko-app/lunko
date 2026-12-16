import { useStore } from '@nanostores/react'
import { useEffect } from 'react'
import { ActivityIndicator, StyleSheet, View } from 'react-native'

import { $findable, readFindable, setFindable } from '@/features/chats/data-access/findable'
import { FIND_COPY } from '@/features/chats/find-copy'
import { copyIn, toUiLanguage, useCopy } from '@/i18n/language'
import { KIT_COPY } from '@/ui/kit-copy'
import { Toggle } from '@/ui/controls'
import { Icon } from '@/ui/icon'
import { radius, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { InfoButton } from '@/ui/sheet'

// Menu's «Findable by handle»: off until the person turns it on. What it means sits under the (i); the
// row says nothing else unless a change did not go through. Until Edge has answered, a spinner stands
// where the switch will be.

/** `language`: the language a screen before the account is saved speaks (sign-in), where Menu's setting is not there yet. */
export function ChatsUiFindableRow({ language }: { language?: string } = {}) {
  const shown = useCopy(FIND_COPY)
  const copy = language === undefined ? shown : copyIn(FIND_COPY, toUiLanguage(language))
  const closeLabel = language === undefined ? undefined : copyIn(KIT_COPY, toUiLanguage(language)).ok
  const palette = usePalette()
  const state = useStore($findable)

  useEffect(() => {
    void readFindable()
  }, [])

  // A read that failed leaves the switch at off and ready: a tap sets what the person wants.
  const waiting = state.busy || !state.asked
  return (
    <Row
      leading={
        <View style={[styles.icon, { backgroundColor: state.on ? palette.accentTint : palette.sunken }]}>
          <Icon color={state.on ? palette.accentText : palette.text2} name="magnifying-glass" size={20} />
        </View>
      }
      subtitle={state.failed ? copy.switchFailed : undefined}
      subtitleColor={state.failed ? palette.semantic.warning.fg : undefined}
      subtitleLines={0}
      title={copy.menuRow}
      titleAccessory={<InfoButton body={copy.menuInfo} closeLabel={closeLabel} size={16} title={copy.menuRow} />}
      titleLines={2}
      trailing={
        waiting ? (
          <ActivityIndicator accessibilityLabel={copy.menuRow} color={palette.accentText} style={styles.spinner} />
        ) : (
          <Toggle accessibilityLabel={copy.menuRow} onChange={(on) => void setFindable(on)} value={state.on} />
        )
      }
    />
  )
}

const styles = StyleSheet.create({
  icon: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  spinner: { minWidth: 52 },
})
