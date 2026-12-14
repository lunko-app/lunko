import { StyleSheet, View } from 'react-native'

import { SavedFeatureScreen } from '@/features/saved/saved-feature-screen'
import { layout } from '@/ui/look'

// Saved on a computer: the phone's own screen in one calm column, kept in this computer's encrypted
// local store. It is a place of its own here, so it has no back button.

export default function SavedPane() {
  return (
    <View style={styles.column}>
      <SavedFeatureScreen back={false} />
    </View>
  )
}

const styles = StyleSheet.create({
  column: { alignSelf: 'center', flex: 1, maxWidth: layout.cardMaxWidth, overflow: 'hidden', width: '100%' },
})
