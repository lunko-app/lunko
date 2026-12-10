import { StyleSheet, View } from 'react-native'

import { Icon, type IconName } from '@/ui/icon'
import { space, usePalette } from '@/ui/look'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

import type { StepMark } from '../data-access/vault-steps'

export interface VaultStepLine {
  icon: IconName
  id: string
  mark: StepMark
  status: string
  title: string
}

/** The steps of a payout, each title read whole: a long one takes the lines it needs instead of being cut. */
export function PracticeVaultSteps({ lines }: { lines: VaultStepLine[] }) {
  const palette = usePalette()
  return (
    <Card level={1} padded={false} style={styles.card}>
      {lines.map((line) => (
        <View accessibilityLabel={`${line.title}. ${line.status}`} accessible key={line.id} style={styles.line}>
          <Icon
            color={line.mark === 'later' ? palette.text3 : palette.accentText}
            name={line.mark === 'done' ? 'check-circle' : line.icon}
            size={22}
          />
          <View style={styles.words}>
            <Txt variant="bodyStrong">{line.title}</Txt>
            <Txt color={line.mark === 'now' ? palette.accentText : palette.text2} variant="subhead">
              {line.status}
            </Txt>
          </View>
        </View>
      ))}
    </Card>
  )
}

const styles = StyleSheet.create({
  card: { paddingHorizontal: space[4], paddingVertical: space[1] },
  line: { alignItems: 'center', flexDirection: 'row', gap: space[3], minHeight: 56, paddingVertical: space[2] },
  words: { flex: 1, gap: 2 },
})
