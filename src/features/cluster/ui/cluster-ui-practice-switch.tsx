import { useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import {
  PRACTICE_CLUSTER_ID,
  REAL_CLUSTER_ID,
  savePracticeChoice,
} from '@/features/cluster/data-access/practice-choice'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Toggle } from '@/ui/controls'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { InfoButton, Sheet, useSheetPalette } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Practice money in the Menu (S-15, H-04): real money by default, practice money one switch away.
// The steps for the wallet sit under the (i) (C-132); leaving practice money first says what changes
// (F-10 (4)), turning it on does not, since practice money risks nothing.

export function ClusterUiPracticeSwitch() {
  const copy = useCopy(MONEY_COPY)
  const palette = usePalette()
  const { cluster, setCluster } = useAppCluster()
  const practice = cluster.id === PRACTICE_CLUSTER_ID
  const [askReal, setAskReal] = useState(false)

  function choose(on: boolean) {
    if (!on) {
      setAskReal(true)
      return
    }
    savePracticeChoice(true)
    setCluster(PRACTICE_CLUSTER_ID)
  }

  function goReal() {
    setAskReal(false)
    savePracticeChoice(false)
    setCluster(REAL_CLUSTER_ID)
  }

  return (
    <Card padded={false} style={styles.card}>
      <Row
        leading={
          <View style={[styles.icon, { backgroundColor: practice ? palette.accentTint : palette.sunken }]}>
            <Icon color={practice ? palette.accentText : palette.text2} filled={practice} name="coins" size={20} />
          </View>
        }
        subtitle={practice ? copy.practiceOnHint : copy.practiceHint}
        subtitleLines={2}
        title={copy.practice}
        titleAccessory={<InfoButton body={copy.practiceSteps} size={16} title={copy.practice} />}
        trailing={<Toggle accessibilityLabel={copy.practice} onChange={choose} value={practice} />}
      />
      <Sheet onClose={() => setAskReal(false)} open={askReal} title={copy.realTitle}>
        <RealMoneyBody onConfirm={goReal} onKeep={() => setAskReal(false)} />
      </Sheet>
    </Card>
  )
}

function RealMoneyBody({ onConfirm, onKeep }: { onConfirm: () => void; onKeep: () => void }) {
  const copy = useCopy(MONEY_COPY)
  const palette = useSheetPalette()
  return (
    <View style={styles.sheetBody}>
      <View style={[styles.sheetNote, { backgroundColor: palette.mood.caution.tint }]}>
        <Icon color={palette.mood.caution.text} name="warning-circle" size={22} />
        <Txt color={palette.text2} style={styles.flex} variant="body">
          {copy.realBody}
        </Txt>
      </View>
      <Button onPress={onConfirm}>{copy.realConfirm}</Button>
      <Button kind="ghost" onPress={onKeep}>
        {copy.realKeep}
      </Button>
    </View>
  )
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: space[4] },
  flex: { flex: 1 },
  icon: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  sheetBody: { gap: space[3] },
  sheetNote: { borderRadius: radius.sm, flexDirection: 'row', gap: space[3], padding: space[4] },
})
