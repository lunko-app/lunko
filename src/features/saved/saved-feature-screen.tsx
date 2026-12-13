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

export function SavedFeatureScreen() {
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
          <IconButton accessibilityLabel={chatsCopy.back} icon="caret-left" onPress={handleBack} />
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
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2], paddingTop: space[2] },
})
