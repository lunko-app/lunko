import { StyleSheet, View } from 'react-native'

import { radius, space, usePalette } from '@/ui/look'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The recovery key on a card: the @name it brings back, then the code in groups of four. The code
// can be selected and copied into a password manager; the screen around it is shielded from capture.

export function AccountUiRecoveryCode({ code, handle }: { code: string; handle: string }) {
  const palette = usePalette()
  return (
    <Card style={styles.card}>
      <Txt tone="secondary" variant="subhead" weight={600}>
        {`@${handle}`}
      </Txt>
      <View style={[styles.code, { backgroundColor: palette.sunken, borderColor: palette.border }]}>
        <Txt selectable selectionColor={palette.accent} style={styles.codeText} tabular variant="title3">
          {code}
        </Txt>
      </View>
    </Card>
  )
}

const styles = StyleSheet.create({
  card: { gap: space[3] },
  code: { borderRadius: radius.md, borderWidth: 1, paddingHorizontal: space[4], paddingVertical: space[4] },
  codeText: { letterSpacing: 1.5, lineHeight: 34 },
})
