import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { openExternal } from '@/core/open-external'
import { useAppCluster } from '@/features/cluster/data-access/cluster-provider'
import { PRACTICE_CLUSTER_ID } from '@/features/cluster/data-access/practice-choice'
import { formatClock } from '@/features/market/util/format'
import { PAY_COPY } from '@/features/pay/pay-copy'
import { useFiatEstimate } from '@/features/pay/data-access/use-fiat-estimate'
import type { PayCurrency } from '@/features/pay/util/pay-request'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { isWalletConnectionCanceled } from '@/features/wallet/ui/wallet-ui-connect-button'
import { formatError } from '@/features/wallet/util/format-error'
import { walletConnectProblem } from '@/features/wallet/util/wallet-errors'
import { approxFiat } from '@/i18n/currency'
import { formatWords } from '@/i18n/format'
import { useCopy, useUiLanguage } from '@/i18n/language'
import { Icon, type IconName } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Well } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Pieces shared by the money cards in a chat: a state line, a well of facts, the "I know them"
// box, the estimate in the person's currency and connecting a wallet with its problem said inside the card.

export type LineTone = 'quiet' | 'calm' | 'caution' | 'danger'

const LINE_ICON: Record<LineTone, IconName> = {
  calm: 'check-circle',
  caution: 'warning-circle',
  danger: 'warning',
  quiet: 'clock',
}

/** A word of explanation under an info icon. */
export interface PayUiInfo {
  title: string
  body: string
}

/**
 * One state of a card: a mood colour, always with its icon and words; `live` lines are read out when they appear.
 * What to do next, when it needs more words, waits under an info icon at the end of the line.
 */
export function PayUiLine({
  icon,
  info,
  live = false,
  text,
  tone,
}: {
  icon?: IconName
  info?: PayUiInfo | null
  live?: boolean
  text: string
  tone: LineTone
}) {
  const palette = usePalette()
  const look =
    tone === 'quiet'
      ? { text: palette.text2, tint: palette.sunken }
      : { text: palette.mood[tone].text, tint: palette.mood[tone].tint }
  return (
    <View accessibilityLiveRegion={live ? 'polite' : undefined} style={[styles.line, { backgroundColor: look.tint }]}>
      <Icon color={look.text} filled={tone !== 'quiet'} name={icon ?? LINE_ICON[tone]} size={18} />
      <Txt color={look.text} style={styles.flex} variant="subhead">
        {text}
      </Txt>
      {info ? <InfoButton body={info.body} size={18} title={info.title} /> : null}
    </View>
  )
}

/** One review fact; a fact that needs a word of explanation carries it under an info icon. */
export interface PayUiFact {
  label: string
  value: string
  info?: { title: string; body: string }
}

/** The review facts before signing: label on the left, the value on the right. */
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

/** The estimate in the person's currency with "as of" and its source, computed when it is looked at. */
export function PayUiFiatLine({ amount, currency }: { amount: string; currency: PayCurrency }) {
  const fiat = useFiatEstimate(currency, amount)
  const lang = useUiLanguage()
  const asOf = lang === 'uk' ? 'станом на' : lang === 'en' ? 'as of' : formatWords(lang).asOf
  if (!fiat.data) return null
  return (
    <View style={styles.fiat}>
      <Txt tabular tone="secondary" variant="subhead">
        {`${approxFiat(fiat.data.value, fiat.data.currency, lang)} · ${asOf} ${formatClock(fiat.data.asOf)}`}
      </Txt>
      {fiat.data.attribution.map((line) => (
        <Pressable accessibilityRole="link" hitSlop={6} key={line.url} onPress={() => void openExternal(line.url)}>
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
  const moneyCopy = useCopy(MONEY_COPY)
  const practice = useAppCluster().cluster.id === PRACTICE_CLUSTER_ID
  const [problem, setProblem] = useState<string | null>(null)
  const [problemInfo, setProblemInfo] = useState<PayUiInfo | null>(null)
  const [connecting, setConnecting] = useState(false)

  async function run() {
    if (connecting) return
    setProblem(null)
    setProblemInfo(null)
    setConnecting(true)
    try {
      await connect()
    } catch (error) {
      const reason = formatError(error)
      const canceled = isWalletConnectionCanceled(error)
      if (__DEV__ && !canceled) console.warn('Wallet connection failed:', reason)
      const kind = walletConnectProblem(error, { canceled, practice, reason })
      setProblem(
        {
          checkNetwork: copy.connectCheckNetwork,
          closed: copy.connectClosed,
          failed: copy.connectFailed,
          otherNetwork: copy.connectOtherNetwork,
          timedOut: copy.connectTimedOut,
        }[kind],
      )
      // Where the person must switch the network in the wallet, the steps (with the network's own name in
      // Practice money) wait under the info icon, never in the line itself.
      if (kind === 'checkNetwork' || kind === 'otherNetwork') {
        setProblemInfo(
          practice
            ? { body: moneyCopy.practiceSteps, title: moneyCopy.practice }
            : { body: copy.realNetworkSteps, title: copy.network },
        )
      }
    } finally {
      setConnecting(false)
    }
  }

  return { connect: run, connecting, problem, problemInfo }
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
