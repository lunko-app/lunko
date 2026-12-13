import { useRouter } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { SAVED_COPY } from '@/features/saved/saved-copy'
import { SavedWorkspace } from '@/features/saved/ui/saved-workspace'
import { useCopy } from '@/i18n/language'
import { IconButton } from '@/ui/button'
import { space } from '@/ui/look'
import { Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

/** `back: false` where Saved is a place of its own (the computer's window), not a page over Chats. */
export function SavedFeatureScreen({ back = true }: { back?: boolean } = {}) {
  const copy = useCopy(SAVED_COPY)
  const chatsCopy = useCopy(CHATS_COPY)
  const router = useRouter()

  function handleBack() {
    if (router.canGoBack()) {
      router.back()
    } else {
      router.replace('/chats')
    }
  }

  return (
    <Screen
      header={
        <View style={styles.header}>
          {back ? <IconButton accessibilityLabel={chatsCopy.back} icon="caret-left" onPress={handleBack} /> : null}
          <Txt accessibilityRole="header" numberOfLines={1} style={styles.flex} variant="title2">
            {copy.title}
          </Txt>
        </View>
      }
    >
      <SavedWorkspace />
    </Screen>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  // As tall as with its back button (and the padding above it), so the title stays in place where
  // there is none (a computer).
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[2],
    minHeight: space.touchTargetMin + space[2],
    paddingTop: space[2],
  },
})
