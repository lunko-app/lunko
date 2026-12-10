import { StyleSheet, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { PRACTICE_CLUSTER_ID } from '@/features/cluster/data-access/practice-choice'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { useCopy } from '@/i18n/language'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Txt } from '@/ui/text'

/**
 * "Practice money" beside a money screen's title while practice money is on, with its one-line answer
 * under (i): every money screen says which money it shows (F-10 (5)). Nothing on real money.
 */
export function ClusterUiPracticeTag() {
  const copy = useCopy(MONEY_COPY)
  const palette = usePalette()
  const { cluster } = useAppCluster()
  if (cluster.id !== PRACTICE_CLUSTER_ID) return null
  return (
    <View style={styles.tag}>
      <View style={[styles.pill, { backgroundColor: palette.mood.calm.tint }]}>
        <Txt color={palette.mood.calm.text} numberOfLines={1} variant="caption">
          {copy.practice}
        </Txt>
      </View>
      <InfoButton body={copy.practiceInfo} size={18} title={copy.practice} />
    </View>
  )
}

const styles = StyleSheet.create({
  pill: { borderRadius: radius.pill, paddingHorizontal: space[2], paddingVertical: 2 },
  tag: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
})
