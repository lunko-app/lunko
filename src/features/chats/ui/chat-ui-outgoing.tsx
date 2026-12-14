import { type ReactNode, useEffect, useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { useCopy } from '@/i18n/language'
import { Icon } from '@/ui/icon'
import { space, usePalette } from '@/ui/look'
import { Txt } from '@/ui/text'

// A message of mine the server does not have yet. A text bubble shows a clock beside its time by
// itself; a card that takes a while dims. One that did not go out says so under it, with "Try again"
// and "Delete": it stays in the chat until one of them, and never goes back into the field. "Delete"
// is left out once the text was handed to the server: it goes out when the network is back.

/** A card that is still on its way after this long dims; a quick one never flickers. */
const SLOW_SEND_MS = 600

function useSlow(active: boolean) {
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!active) return
    const timer = setTimeout(() => setSlow(true), SLOW_SEND_MS)
    return () => clearTimeout(timer)
  }, [active])
  return active && slow
}

export function ChatUiOutgoing({
  card,
  children,
  delivery,
  onDelete,
  onRetry,
}: {
  /** A card rather than a text bubble (a bubble shows its own clock). */
  card: boolean
  children: ReactNode
  delivery: 'sending' | 'failed'
  /** Unset when the text cannot be cancelled (it was handed to the server and goes out when it can). */
  onDelete: (() => void) | undefined
  onRetry: () => void
}) {
  const copy = useCopy(CHATS_COPY)
  const palette = usePalette()
  const slow = useSlow(card && delivery === 'sending')
  const tone = palette.mood.caution.text
  return (
    <View>
      <View
        accessibilityLabel={slow ? copy.sending : undefined}
        accessible={slow ? true : undefined}
        style={slow ? styles.dim : undefined}
      >
        {children}
      </View>
      {delivery === 'failed' ? (
        <View style={styles.failed}>
          <Icon color={tone} filled name="warning-circle" size={16} />
          <Txt color={tone} variant="footnote">
            {copy.notSent}
          </Txt>
          <Pressable accessibilityRole="button" hitSlop={10} onPress={onRetry}>
            <Txt color={tone} variant="footnote" weight={700}>
              {copy.tryAgain}
            </Txt>
          </Pressable>
          {onDelete ? (
            <Pressable accessibilityRole="button" hitSlop={10} onPress={onDelete}>
              <Txt tone="secondary" variant="footnote" weight={700}>
                {copy.delete}
              </Txt>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  )
}

const styles = StyleSheet.create({
  dim: { opacity: 0.55 },
  failed: {
    alignItems: 'center',
    alignSelf: 'flex-end',
    flexDirection: 'row',
    gap: space[1],
    paddingTop: space[1],
  },
})
