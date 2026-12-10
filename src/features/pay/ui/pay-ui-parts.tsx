import { useState } from 'react'
import { Linking, Pressable, StyleSheet, View } from 'react-native'

import { formatClock } from '@/features/market/util/format'
import { PAY_COPY } from '@/features/pay/pay-copy'
import { useFiatEstimate } from '@/features/pay/data-access/use-fiat-estimate'
import type { PayCurrency } from '@/features/pay/util/pay-request'
import { isWalletConnectionCanceled } from '@/features/wallet/ui/wallet-ui-connect-button'
import { formatError } from '@/features/wallet/util/format-error'
import { formatWords, localNumber, numberMarks } from '@/i18n/format'
import { type UiLanguage, useCopy, useUiLanguage } from '@/i18n/language'
import { Icon, type IconName } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Well } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Pieces shared by the money cards in a chat: a state line, a well of facts, the "I know them"
// box, the hryvnia estimate and connecting a wallet with its problem said inside the card.

export type LineTone = 'quiet' | 'calm' | 'caution' | 'danger'

const LINE_ICON: Record<LineTone, IconName> = {
  calm: 'check-circle',
  caution: 'warning-circle',
  danger: 'warning',
  quiet: 'clock',
}

/** One state of a card: a mood colour, always with its icon and words (P-07). */
export function PayUiLine({ icon, text, tone }: { icon?: IconName; text: string; tone: LineTone }) {
  const palette = usePalette()
  const look =
    tone === 'quiet'
      ? { text: palette.text2, tint: palette.sunken }
      : { text: palette.mood[tone].text, tint: palette.mood[tone].tint }
  return (
    <View style={[styles.line, { backgroundColor: look.tint }]}>
      <Icon color={look.text} filled={tone !== 'quiet'} name={icon ?? LINE_ICON[tone]} size={18} />
      <Txt color={look.text} style={styles.flex} variant="subhead">
        {text}
      </Txt>
    </View>
  )
}

/** One review fact; a fact that needs a word of explanation carries it under an info icon (B-09). */
export interface PayUiFact {
  label: string
  value: string
  info?: { title: string; body: string }
}

/** The review facts before signing (M-07): label on the left, the value on the right. */
export function PayUiFacts({ rows }: { rows: PayUiFact[] }) {
  return (
    <Well style={styles.facts}>
      {rows.map((row) => (
        <View key={row.label} style={styles.fact}>
          <View style={styles.factLabel}>
            <Txt tone="secondary" variant="subhead">
              {row.label}
            </Txt>
            {row.info ? <InfoButton body={row.info.body} size={16} title={row.info.title} /> : null}
          </View>
          <Txt align="right" style={styles.flex} tabular variant="subhead" weight={600}>
            {row.value}
          </Txt>
        </View>
      ))}
    </Well>
  )
}

/** A box the person ticks before the money button unlocks. */
export function PayUiCheckbox({
  checked,
  label,
  onChange,
}: {
  checked: boolean
  label: string
  onChange: (checked: boolean) => void
}) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      hitSlop={6}
      onPress={() => onChange(!checked)}
      style={styles.checkRow}
    >
      <View
        style={[
          styles.box,
          checked
            ? { backgroundColor: palette.accent, borderColor: palette.accent }
            : { backgroundColor: 'transparent', borderColor: palette.borderStrong },
        ]}
      >
        {checked ? <Icon color={palette.onAccent} name="check" size={14} /> : null}
      </View>
      <Txt style={styles.flex} variant="subhead">
        {label}
      </Txt>
    </Pressable>
  )
}

/** "≈ 12,30 ₴" or "≈ ₴12.30": an estimate, never the amount the person signs (CLAIMS §6). */
export function formatUahIn(value: number, lang: UiLanguage): string {
  const digits = value >= 1000 ? 0 : 2
  const [whole = '0', fraction] = value.toFixed(digits).split('.')
  if (lang !== 'en' && lang !== 'uk')
    return `≈ ${numberMarks(lang).hryvnia.replace('{n}', localNumber(value.toFixed(digits), lang))}`
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'uk' ? ' ' : ',')
  if (lang === 'uk') return `≈ ${fraction ? `${grouped},${fraction}` : grouped} ₴`
  return `≈ ₴${fraction ? `${grouped}.${fraction}` : grouped}`
}

/** The hryvnia estimate with "as of" and its source, computed when it is looked at (A-10). */
export function PayUiFiatLine({ amount, currency }: { amount: string; currency: PayCurrency }) {
  const fiat = useFiatEstimate(currency, amount)
  const lang = useUiLanguage()
  const asOf = lang === 'uk' ? 'станом на' : lang === 'en' ? 'as of' : formatWords(lang).asOf
  if (!fiat.data) return null
  return (
    <View style={styles.fiat}>
      <Txt tabular tone="secondary" variant="subhead">
        {`${formatUahIn(fiat.data.uah, lang)} · ${asOf} ${formatClock(fiat.data.asOf)}`}
      </Txt>
      {fiat.data.attribution.map((line) => (
        <Pressable accessibilityRole="link" hitSlop={6} key={line.url} onPress={() => void Linking.openURL(line.url)}>
          <Txt style={styles.link} tone="tertiary" variant="footnote">
            {line.text}
          </Txt>
        </Pressable>
      ))}
    </View>
  )
}

/** Connects a wallet; when it fails, the card says why in plain words instead of a toast. */
export function useWalletConnect(connect: () => Promise<unknown>) {
  const copy = useCopy(PAY_COPY)
  const [problem, setProblem] = useState<string | null>(null)
  const [connecting, setConnecting] = useState(false)

  async function run() {
    if (connecting) return
    setProblem(null)
    setConnecting(true)
    try {
      await connect()
    } catch (error) {
      const reason = formatError(error)
      const canceled = isWalletConnectionCanceled(error)
      if (!canceled) console.warn('Wallet connection failed:', reason)
      setProblem(
        canceled ? copy.connectClosed : /timed out|timeout/i.test(reason) ? copy.connectTimedOut : copy.connectFailed,
      )
    } finally {
      setConnecting(false)
    }
  }

  return { connect: run, connecting, problem }
}

const styles = StyleSheet.create({
  box: {
    alignItems: 'center',
    borderRadius: 6,
    borderWidth: 2,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  checkRow: { alignItems: 'center', flexDirection: 'row', gap: space[3], minHeight: 36 },
  fact: { alignItems: 'baseline', flexDirection: 'row', gap: space[3] },
  factLabel: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
  facts: { gap: space[2] },
  fiat: { alignItems: 'center', columnGap: space[2], flexDirection: 'row', flexWrap: 'wrap' },
  flex: { flex: 1 },
  line: {
    alignItems: 'center',
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[3],
    paddingVertical: space[2] + 2,
  },
  link: { textDecorationLine: 'underline' },
})
