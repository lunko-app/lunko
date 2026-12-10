import { router } from 'expo-router'
import { StyleSheet, View } from 'react-native'

import { useCopy } from '@/i18n/language'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { Card } from '@/ui/surface'

import { PRACTICE_VAULT_COPY } from './practice-vault-copy'

export { forgetPracticeVault } from './forget'

/** The way into the practice vault from Money, in a build with LUNKO_PQ=1 only. */
export function PracticeVaultEntry() {
  const copy = useCopy(PRACTICE_VAULT_COPY)
  const palette = usePalette()
  return (
    <Card level={1} padded={false} style={styles.list}>
      <Row
        chevron
        leading={
          <View style={[styles.badge, { backgroundColor: palette.sunken }]}>
            <Icon color={palette.text} name="key" size={20} />
          </View>
        }
        onPress={() => router.push('/practice-vault')}
        subtitle={copy.entrySubtitle}
        // The practice line is read whole (CLAIMS.md): no limit, a long one takes a third line.
        subtitleLines={0}
        title={copy.title}
      />
    </Card>
  )
}

const styles = StyleSheet.create({
  badge: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  list: { paddingHorizontal: space[4], paddingVertical: space[1] },
})
