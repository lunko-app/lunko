import { StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { useCopy } from '@/i18n/language'
import { radius, space, usePalette } from '@/ui/look'
import { Txt } from '@/ui/text'

/** The "Demo bot" label every bot chat carries (H-03). */
export function BotPill() {
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  return (
    <View style={[styles.pill, { backgroundColor: palette.mood.think.tint }]}>
      <Txt color={palette.mood.think.text} numberOfLines={1} variant="caption">
        {copy.botLabel}
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  pill: { borderRadius: radius.pill, paddingHorizontal: space[2], paddingVertical: 2 },
})
