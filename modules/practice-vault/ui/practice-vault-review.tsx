import { StyleSheet, View } from 'react-native'

import { PayUiFacts } from '@/features/pay/ui/pay-ui-parts'
import { useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { space } from '@/ui/look'
import { Sheet } from '@/ui/sheet'
import { Txt } from '@/ui/text'

import { PRACTICE_VAULT_COPY } from '../practice-vault-copy'

export interface ReviewFact {
  label: string
  value: string
  info?: { title: string; body: string }
}

/**
 * The check before every signature (M-07): what it does, the amount, where it goes, what it takes from
 * the wallet, the network fee and the network. One action, in the dark room of Twilight (B-08).
 */
export function PracticeVaultReview({
  facts,
  note,
  onCancel,
  onSign,
  open,
}: {
  facts: ReviewFact[]
  note?: string
  onCancel: () => void
  onSign: () => void
  open: boolean
}) {
  const copy = useCopy(PRACTICE_VAULT_COPY)
  return (
    <Sheet dark onClose={onCancel} open={open} title={copy.review.title}>
      <View style={styles.body}>
        <PayUiFacts rows={facts} />
        {note ? (
          <Txt tone="secondary" variant="footnote">
            {note}
          </Txt>
        ) : null}
        <Txt tone="secondary" variant="footnote">
          {copy.practiceOnly}
        </Txt>
        <Txt tone="tertiary" variant="footnote">
          {copy.review.noUndo}
        </Txt>
        <Button icon="signature" kind="money" onPress={onSign}>
          {copy.review.sign}
        </Button>
        <Button kind="ghost" onPress={onCancel} size="small">
          {copy.review.cancel}
        </Button>
      </View>
    </Sheet>
  )
}

const styles = StyleSheet.create({
  body: { gap: space[3] },
})
