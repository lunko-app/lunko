import type { ReactNode } from 'react'
import { Platform, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useScreenShield } from '@/adapters/screen-shield'
import { SPACES_COPY } from '@/features/spaces/spaces-copy'
import { useCopy } from '@/i18n/language'
import { IconButton } from '@/ui/button'
import { Icon, type IconName } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Txt } from '@/ui/text'

// Shared pills and header chrome for community spaces. Every badge combines an icon and words, so
// colour never carries meaning on its own.

export function SeekerPill({ label }: { label: string }) {
  const palette = usePalette()
  return (
    <View
      style={[
        styles.pill,
        {
          backgroundColor: palette.mood.calm.tint,
          borderColor: alpha(palette.mood.calm.text, 0.25),
        },
      ]}
    >
      <Icon color={palette.mood.calm.text} filled name="check-circle" size={14} />
      <Txt color={palette.mood.calm.text} numberOfLines={1} variant="caption" weight={700}>
        {label}
      </Txt>
    </View>
  )
}

export function SpaceStatusPill({
  icon,
  label,
  tone = 'quiet',
}: {
  icon: IconName
  label: string
  tone?: 'quiet' | 'calm' | 'accent'
}) {
  const palette = usePalette()
  const look =
    tone === 'calm'
      ? { bg: palette.mood.calm.tint, border: alpha(palette.mood.calm.text, 0.25), fg: palette.mood.calm.text }
      : tone === 'accent'
        ? { bg: palette.accentTint, border: alpha(palette.accentFill, 0.28), fg: palette.accentText }
        : { bg: palette.sunken, border: palette.border, fg: palette.text2 }

  return (
    <View style={[styles.pill, { backgroundColor: look.bg, borderColor: look.border }]}>
      <Icon color={look.fg} filled={tone !== 'quiet'} name={icon} size={13} />
      <Txt color={look.fg} numberOfLines={1} tabular variant="caption" weight={600}>
        {label}
      </Txt>
    </View>
  )
}

/** The one small word on everything the community preview made up: a space, a person, a count, a post. */
export function SamplePill() {
  const copy = useCopy(SPACES_COPY)
  return <SpaceStatusPill icon="info" label={copy.list.sample} />
}

export function NothingLeavesInfoButton({ active, scopeId }: { active: boolean; scopeId: string }) {
  const copy = useCopy(SPACES_COPY)
  const capabilities = useScreenShield(active, scopeId)
  if (!active) return null
  const body =
    Platform.OS === 'android' && capabilities.systemCaptureProtected
      ? copy.nothingLeaves.androidBody
      : copy.nothingLeaves.otherOsBody
  return (
    <InfoButton accessibilityLabel={copy.nothingLeaves.title} body={body} size={18} title={copy.nothingLeaves.title} />
  )
}

export function SpaceTopBar({
  leading,
  onBack,
  backLabel,
  subtitle,
  title,
  trailing,
}: {
  leading?: ReactNode
  onBack: () => void
  backLabel: string
  title: string
  subtitle?: string
  trailing?: ReactNode
}) {
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  return (
    <View
      style={[
        styles.topBar,
        {
          backgroundColor: palette.surface,
          borderBottomColor: palette.border,
          paddingTop: Math.max(insets.top, space[2]),
        },
      ]}
    >
      <IconButton accessibilityLabel={backLabel} icon="caret-left" onPress={onBack} />
      {leading}
      <View style={styles.titleBox}>
        <Txt numberOfLines={1} variant="bodyStrong">
          {title}
        </Txt>
        {subtitle ? (
          <View style={styles.subtitleRow}>
            <Txt numberOfLines={1} tone="secondary" variant="caption">
              {subtitle}
            </Txt>
          </View>
        ) : null}
      </View>
      {trailing ? <View style={styles.trailing}>{trailing}</View> : null}
    </View>
  )
}

const styles = StyleSheet.create({
  pill: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: space[2] + 2,
    paddingVertical: 3,
  },
  subtitleRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: 4,
  },
  titleBox: {
    flex: 1,
    gap: 1,
  },
  topBar: {
    alignItems: 'center',
    borderBottomWidth: 1,
    flexDirection: 'row',
    gap: space[2],
    paddingBottom: space[2],
    paddingHorizontal: space[2],
  },
  trailing: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[1],
  },
})
