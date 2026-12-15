import { type ReactElement, useState } from 'react'
import { StyleSheet, View } from 'react-native'

import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import {
  type MoneyKind,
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

// Practice money: real money by default, practice money one switch away, in Money
// and in the Menu. The steps for the wallet sit under the (i). Leaving practice money first
// says what changes; turning it on does not, since practice money risks nothing.

/** The person's practice-money switch, shared by the row and by every one-tap fix. */
function usePracticeMoney(): { askReal: () => void; practice: boolean; sheet: ReactElement; turnOn: () => void } {
  const copy = useCopy(MONEY_COPY)
  const { cluster, setCluster } = useAppCluster()
  const [asking, setAsking] = useState(false)

  function turnOn() {
    savePracticeChoice(true)
    setCluster(PRACTICE_CLUSTER_ID)
  }

  function goReal() {
    setAsking(false)
    savePracticeChoice(false)
    setCluster(REAL_CLUSTER_ID)
  }

  const sheet = (
    <Sheet onClose={() => setAsking(false)} open={asking} title={copy.realTitle}>
      <RealMoneyBody onConfirm={goReal} onKeep={() => setAsking(false)} />
    </Sheet>
  )
  return { askReal: () => setAsking(true), practice: cluster.id === PRACTICE_CLUSTER_ID, sheet, turnOn }
}

/** The Practice money row with its switch: in Money and in the Menu. */
export function ClusterUiPracticeSwitch() {
  const copy = useCopy(MONEY_COPY)
  const palette = usePalette()
  const money = usePracticeMoney()
  const practice = money.practice

  return (
    <Card padded={false} style={styles.card}>
      <Row
        leading={
          <View style={[styles.icon, { backgroundColor: practice ? palette.accentTint : palette.sunken }]}>
            <Icon color={practice ? palette.accentText : palette.text2} filled={practice} name="coins" size={20} />
          </View>
        }
        subtitle={practice ? copy.practiceOnHint : copy.practiceHint}
        subtitleLines={0}
        title={copy.practice}
        titleLines={2}
        titleAccessory={<InfoButton body={copy.practiceSteps} size={16} title={copy.practice} />}
        trailing={
          <Toggle
            accessibilityLabel={copy.practice}
            onChange={(on) => (on ? money.turnOn() : money.askReal())}
            value={practice}
          />
        }
      />
      {money.sheet}
    </Card>
  )
}

/**
 * The switch a request, receipt or swap needs, as one tap: Practice money on at once, with the
 * wallet's steps under the (i); real money after the same question as the row asks, with the reason
 * under the (i). No line above repeats what the button or the card already says.
 */
export function ClusterUiPracticeFix({ info, to }: { info?: { body: string; title: string }; to: MoneyKind }) {
  const copy = useCopy(MONEY_COPY)
  const money = usePracticeMoney()
  const reason = to === 'practice' ? { body: copy.practiceSteps, title: copy.practice } : info

  return (
    <View style={styles.fix}>
      <Button
        icon="coins"
        kind="secondary"
        onPress={to === 'practice' ? money.turnOn : money.askReal}
        size="small"
        style={styles.flex}
        // Large type wraps the label to a second line instead of cutting it.
        wrap
      >
        {to === 'practice' ? copy.practiceTurnOn : copy.realConfirm}
      </Button>
      {reason ? <InfoButton body={reason.body} size={18} title={reason.title} /> : null}
      {money.sheet}
    </View>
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
  fix: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  flex: { flex: 1 },
  icon: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  sheetBody: { gap: space[3] },
  sheetNote: { borderRadius: radius.sm, flexDirection: 'row', gap: space[3], padding: space[4] },
})
