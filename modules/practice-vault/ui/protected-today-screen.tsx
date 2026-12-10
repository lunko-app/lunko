import { StyleSheet, View } from 'react-native'

import { useCopy } from '@/i18n/language'
import { space } from '@/ui/look'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'

import { PRACTICE_VAULT_COPY } from '../practice-vault-copy'
import { VaultHeader } from './practice-vault-header'

/** "What is protected today": the five lines always stand together, none of them alone. */
export function ProtectedTodayScreen() {
  const copy = useCopy(PRACTICE_VAULT_COPY)
  return (
    <Screen header={<VaultHeader title={copy.protectedTitle} />}>
      <Card level={2}>
        <View style={styles.lines}>
          {copy.protectedLines.map((line) => (
            <Txt key={line.label} variant="body">
              <Txt variant="bodyStrong">{line.label}</Txt> {line.text}
            </Txt>
          ))}
        </View>
      </Card>
    </Screen>
  )
}

const styles = StyleSheet.create({
  lines: { gap: space[4] },
})
