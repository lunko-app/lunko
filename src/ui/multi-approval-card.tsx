import { StyleSheet, View } from 'react-native'

import {
  type DurationUnitLabels,
  formatRemainingDelay,
  type MultiApprovalScope,
  type MultiApprovalStage,
  type MultiApprovalState,
  selectMultiApprovalView,
} from '@/core/multi-approval'
import type { SourceLanguage } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Icon, type IconName } from '@/ui/icon'
import { type Palette, radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card, Well } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Shared Multi-Confirmation Request Card (DECISIONS W-03, W-12, W-13, B-09, M-07, P-07):
// One token-styled card for Vault ("Сейф"), Family ("Сімейний сейф") and Team ("Команда").
// - Strict B-09: zero technical text, zero raw addresses on face, needed explanations behind (i).
// - Fixed money & state semantics: user themes never recolour sums, money actions or state pills.
// - Tabular numerals on sums, confirmation counts and delay countdowns.

export interface MultiApprovalCopy {
  readonly scopes: Readonly<Record<MultiApprovalScope, string>>
  readonly stages: {
    readonly requested: string
    readonly collecting: (confirmed: number, required: number) => string
    readonly timelock: (countdown: string) => string
    readonly ready: string
    readonly executed: string
    readonly cancelled: string
  }
  readonly confirmationsLabel: (confirmed: number, required: number, total: number) => string
  readonly recipientLabel: string
  readonly delayLabel: string
  readonly networkFeeLabel: string
  readonly confirmAction: string
  readonly executeAction: string
  readonly cancelAction: string
  readonly extendDelayAction: string
  readonly units: DurationUnitLabels
}

export const MULTI_APPROVAL_COPY: Readonly<Record<SourceLanguage, MultiApprovalCopy>> = {
  en: {
    cancelAction: 'Cancel',
    confirmAction: 'Confirm',
    confirmationsLabel: (confirmed, required, total) => `${confirmed} of ${required} confirmations (${total} keys)`,
    delayLabel: 'Waiting time',
    executeAction: 'Send payout',
    extendDelayAction: 'Extend delay',
    networkFeeLabel: 'Network fee',
    recipientLabel: 'Recipient',
    scopes: {
      family: 'Family vault',
      team: 'Team',
      vault: 'Vault',
    },
    stages: {
      cancelled: 'Cancelled',
      collecting: (confirmed, required) => `${confirmed} of ${required} confirmed`,
      executed: 'Executed',
      ready: 'Ready to send',
      requested: 'Requested',
      timelock: (countdown) => `Waiting · ${countdown}`,
    },
    units: { days: 'd', hours: 'h', minutes: 'm', seconds: 's' },
  },
  uk: {
    cancelAction: 'Скасувати',
    confirmAction: 'Підтвердити',
    confirmationsLabel: (confirmed, required, total) => `${confirmed} із ${required} підтверджень (усього ${total})`,
    delayLabel: 'Затримка до виплати',
    executeAction: 'Виконати виплату',
    extendDelayAction: 'Подовжити затримку',
    networkFeeLabel: 'Комісія мережі',
    recipientLabel: 'Одержувач',
    scopes: {
      family: 'Сімейний сейф',
      team: 'Команда',
      vault: 'Сейф',
    },
    stages: {
      cancelled: 'Скасовано',
      collecting: (confirmed, required) => `Підтверджено ${confirmed} із ${required}`,
      executed: 'Виконано',
      ready: 'Готово до виплати',
      requested: 'Запит',
      timelock: (countdown) => `Затримка · ${countdown}`,
    },
    units: { days: 'д', hours: 'год', minutes: 'хв', seconds: 'с' },
  },
}

const SCOPE_ICONS: Readonly<Record<MultiApprovalScope, IconName>> = {
  family: 'users-three',
  team: 'buildings',
  vault: 'shield-check',
}

interface StageVisual {
  readonly bg: string
  readonly fg: string
  readonly icon: IconName
}

/** State colours come strictly from fixed semantic/quiet tokens — never from the user's theme (B-09 (4)). */
export function multiApprovalStageVisual(palette: Palette, stage: MultiApprovalStage): StageVisual {
  switch (stage) {
    case 'requested':
    case 'collecting':
      return { bg: palette.semantic.info.bg, fg: palette.semantic.info.fg, icon: 'list-checks' }
    case 'timelock':
      return { bg: palette.semantic.warning.bg, fg: palette.semantic.warning.fg, icon: 'timer' }
    case 'ready':
      return { bg: palette.semantic.success.bg, fg: palette.semantic.success.fg, icon: 'lock' }
    case 'executed':
      return { bg: palette.semantic.success.bg, fg: palette.semantic.success.fg, icon: 'check-circle' }
    case 'cancelled':
      return { bg: palette.accents.quiet.tint, fg: palette.accents.quiet.text, icon: 'x-circle' }
  }
}

export interface MultiApprovalCardProps {
  readonly state: MultiApprovalState
  /** Formatted token amount, e.g. "250 USDC" or "1,5 SOL". */
  readonly amountText: string
  /** Optional fiat estimate with approximate sign and timestamp, e.g. "≈ $250 · as of 14:02" (A-10). */
  readonly fiatEstimateText?: string
  /** Human display name of the recipient (C-135) — never a raw wallet address on the card face (B-09). */
  readonly recipientName: string
  /** Optional @handle shown quietly beneath the recipient's display name (C-135). */
  readonly recipientHandle?: string
  /** Optional formatted Solana network fee shown before signing (M-07). */
  readonly networkFeeText?: string
  /** Optional short human explanation tucked behind the (i) button (B-09). */
  readonly info?: { readonly title: string; readonly body: string }
  readonly copy?: MultiApprovalCopy
  readonly nowMs?: number
  readonly busyAction?: 'confirm' | 'execute' | 'cancel' | 'extend' | null
  readonly hasCurrentUserConfirmed?: boolean
  readonly onConfirm?: () => void
  readonly onExecute?: () => void
  readonly onCancel?: () => void
  readonly onExtendDelay?: () => void
}

export function MultiApprovalCard({
  amountText,
  busyAction = null,
  copy = MULTI_APPROVAL_COPY.uk,
  fiatEstimateText,
  hasCurrentUserConfirmed = false,
  info,
  networkFeeText,
  nowMs,
  onCancel,
  onConfirm,
  onExecute,
  onExtendDelay,
  recipientHandle,
  recipientName,
  state,
}: MultiApprovalCardProps) {
  const palette = usePalette()
  const view = selectMultiApprovalView(state, nowMs)
  const countdown = formatRemainingDelay(view.remainingDelaySeconds, copy.units)
  const visual = multiApprovalStageVisual(palette, view.stage)

  const stageText =
    view.stage === 'collecting'
      ? copy.stages.collecting(view.confirmedCount, view.requiredCount)
      : view.stage === 'timelock'
        ? copy.stages.timelock(countdown)
        : copy.stages[view.stage]

  const scopeLabel = copy.scopes[state.scope]
  const busy = busyAction !== null

  return (
    <Card accessibilityLabel={`${scopeLabel}: ${amountText}, ${stageText}`} style={styles.card}>
      <View style={styles.header}>
        <View style={styles.scopeRow}>
          <View style={[styles.scopeBadge, { backgroundColor: palette.sunken }]}>
            <Icon color={palette.text2} name={SCOPE_ICONS[state.scope]} size={18} />
          </View>
          <Txt numberOfLines={1} style={styles.fill} tone="secondary" variant="subhead">
            {scopeLabel}
          </Txt>
        </View>
        <View style={styles.headerRight}>
          <View style={[styles.stagePill, { backgroundColor: visual.bg }]}>
            <Icon color={visual.fg} filled={view.stage === 'executed'} name={visual.icon} size={16} />
            <Txt color={visual.fg} numberOfLines={1} tabular variant="caption">
              {stageText}
            </Txt>
          </View>
          {info ? <InfoButton body={info.body} size={18} title={info.title} /> : null}
        </View>
      </View>

      <View style={styles.amountBlock}>
        <Txt color={palette.text} numberOfLines={2} tabular variant="title1">
          {amountText}
        </Txt>
        {fiatEstimateText ? (
          <Txt numberOfLines={1} tabular tone="secondary" variant="subhead">
            {fiatEstimateText}
          </Txt>
        ) : null}
      </View>

      <Well style={styles.facts}>
        <View style={styles.factRow}>
          <Txt tone="secondary" variant="subhead">
            {copy.recipientLabel}
          </Txt>
          <View style={styles.factValue}>
            <Txt align="right" numberOfLines={2} variant="callout">
              {recipientName}
            </Txt>
            {recipientHandle ? (
              <Txt align="right" numberOfLines={1} tone="tertiary" variant="footnote">
                {recipientHandle}
              </Txt>
            ) : null}
          </View>
        </View>

        <View style={styles.factRow}>
          <Txt style={styles.fill} tabular tone="secondary" variant="subhead">
            {copy.confirmationsLabel(view.confirmedCount, view.requiredCount, view.totalCount)}
          </Txt>
        </View>

        <View accessibilityRole="progressbar" style={[styles.progressTrack, { backgroundColor: palette.border }]}>
          <View
            style={[
              styles.progressFill,
              {
                backgroundColor: visual.fg,
                width: `${Math.round(view.progressRatio * 100)}%`,
              },
            ]}
          />
        </View>

        {view.stage === 'timelock' ? (
          <View style={styles.factRow}>
            <Txt tone="secondary" variant="subhead">
              {copy.delayLabel}
            </Txt>
            <Txt tabular variant="callout">
              {countdown}
            </Txt>
          </View>
        ) : null}

        {networkFeeText ? (
          <View style={styles.factRow}>
            <Txt tone="secondary" variant="subhead">
              {copy.networkFeeLabel}
            </Txt>
            <Txt tabular variant="subhead">
              {networkFeeText}
            </Txt>
          </View>
        ) : null}
      </Well>

      {!view.isTerminal ? (
        <View style={styles.actions}>
          {view.canConfirm && onConfirm && !hasCurrentUserConfirmed ? (
            <Button
              disabled={busy && busyAction !== 'confirm'}
              icon="check"
              kind="money"
              loading={busyAction === 'confirm'}
              onPress={onConfirm}
            >
              {copy.confirmAction}
            </Button>
          ) : null}

          {view.canExecute && onExecute ? (
            <Button
              disabled={busy && busyAction !== 'execute'}
              icon="paper-plane-tilt"
              kind="money"
              loading={busyAction === 'execute'}
              onPress={onExecute}
            >
              {copy.executeAction}
            </Button>
          ) : null}

          {onExtendDelay && (view.stage === 'collecting' || view.stage === 'timelock' || view.stage === 'ready') ? (
            <Button
              disabled={busy && busyAction !== 'extend'}
              icon="clock"
              kind="secondary"
              loading={busyAction === 'extend'}
              onPress={onExtendDelay}
              size="small"
            >
              {copy.extendDelayAction}
            </Button>
          ) : null}

          {view.canCancel && onCancel ? (
            <Button
              disabled={busy && busyAction !== 'cancel'}
              kind="ghost"
              loading={busyAction === 'cancel'}
              onPress={onCancel}
              size="small"
            >
              {copy.cancelAction}
            </Button>
          ) : null}
        </View>
      ) : null}
    </Card>
  )
}

const styles = StyleSheet.create({
  actions: { gap: space[2] },
  amountBlock: { gap: space[1] },
  card: { gap: space[3] },
  factRow: { alignItems: 'flex-start', flexDirection: 'row', gap: space[3], justifyContent: 'space-between' },
  factValue: { alignItems: 'flex-end', flexShrink: 1, gap: space[1] },
  facts: { gap: space[2] },
  fill: { flex: 1 },
  header: { alignItems: 'center', flexDirection: 'row', gap: space[2], justifyContent: 'space-between' },
  headerRight: { alignItems: 'center', flexDirection: 'row', gap: space[1] },
  progressFill: { borderRadius: radius.pill, height: space[2] },
  progressTrack: { borderRadius: radius.pill, height: space[2], overflow: 'hidden', width: '100%' },
  scopeBadge: {
    alignItems: 'center',
    borderRadius: radius.xs,
    height: space[8],
    justifyContent: 'center',
    width: space[8],
  },
  scopeRow: { alignItems: 'center', flex: 1, flexDirection: 'row', gap: space[2] },
  stagePill: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flexDirection: 'row',
    gap: space[1],
    paddingHorizontal: space[3],
    paddingVertical: space[1],
  },
})
