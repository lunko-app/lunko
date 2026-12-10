import { router } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { useCopy } from '@/i18n/language'
import { IconButton } from '@/ui/button'
import { space } from '@/ui/look'
import { Txt } from '@/ui/text'

import { PRACTICE_VAULT_COPY } from '../practice-vault-copy'

/** The top of a vault screen, as the other screens opened from Money draw it. */
export function VaultHeader({ title }: { title: string }) {
  const copy = useCopy(PRACTICE_VAULT_COPY)
  return (
    <View style={styles.header}>
      <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
      <Txt accessibilityRole="header" style={styles.flex} variant="title2">
        {title}
      </Txt>
    </View>
  )
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2], paddingTop: space[2] },
})
