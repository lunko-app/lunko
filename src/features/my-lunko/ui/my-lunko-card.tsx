import { useState } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'

import { applyMode, setFeature, setStartTab, useFeatures } from '@/features/my-lunko/data-access/features-store'
import {
  currentMode,
  FEATURE_KEYS,
  type FeatureKey,
  MODE_NAMES,
  type ModeName,
  type StartTab,
} from '@/features/my-lunko/util/features'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { Segmented, Toggle } from '@/ui/controls'
import { Icon, type IconName } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { InfoButton, Sheet, useSheetPalette } from '@/ui/sheet'
import { Card, SectionTitle } from '@/ui/surface'
import { textStyle, Txt, useLargeText } from '@/ui/text'

// "My LUNKO" in the Me tab (P-14): three ready modes, a switch per feature and the start tab.
// Switching Money off first says what happens to the funds (P-14 (3)).

const FEATURE_ICONS: Record<FeatureKey, IconName> = {
  helper: 'smiley-wink',
  lens: 'scan',
  money: 'wallet',
  swap: 'arrows-down-up',
  translate: 'translate',
}

const MODE_ICONS: Record<ModeName, IconName> = {
  friends: 'users-three',
  market: 'chart-line-up',
  messenger: 'chats-circle',
  wallet: 'wallet',
}

export function MyLunkoCard() {
  const copy = useCopy(SETTINGS_COPY)
  const palette = usePalette()
  const features = useFeatures()
  // With large text set on the phone three modes side by side would cut their names: one under another.
  const stacked = useLargeText()
  const mode = currentMode(features)
  const [askMoneyOff, setAskMoneyOff] = useState(false)

  const startTabs: { id: StartTab; label: string }[] = [
    { id: 'chats', label: copy.startTabs.chats },
    ...(features.money ? [{ id: 'money' as const, label: copy.startTabs.money }] : []),
    ...(features.lens ? [{ id: 'lunko' as const, label: copy.startTabs.lunko }] : []),
  ]
  const selectedStart = startTabs.some((tab) => tab.id === features.startTab) ? features.startTab : 'chats'

  function change(key: FeatureKey, on: boolean) {
    if (key === 'money' && !on) {
      setAskMoneyOff(true)
      return
    }
    setFeature(key, on)
  }

  return (
    <>
      <SectionTitle accessory={<InfoButton body={copy.myLunkoInfo} title={copy.myLunko} />}>
        {copy.myLunko}
      </SectionTitle>
      <View style={[styles.modes, stacked ? styles.modesStacked : null]}>
        {MODE_NAMES.map((name) => {
          const selected = mode === name
          return (
            <Pressable
              accessibilityHint={copy.modes[name].hint}
              accessibilityRole="button"
              accessibilityState={{ selected }}
              key={name}
              onPress={() => applyMode(name)}
              style={({ pressed }) => [
                styles.mode,
                stacked ? styles.modeStacked : null,
                {
                  backgroundColor: selected ? palette.accentTint : palette.surface,
                  borderColor: selected ? alpha(palette.accentFill, 0.55) : palette.border,
                },
                pressed ? { opacity: 0.85 } : null,
              ]}
            >
              {stacked ? (
                <>
                  <Icon
                    color={selected ? palette.accentText : palette.text2}
                    filled={selected}
                    name={MODE_ICONS[name]}
                    size={22}
                  />
                  <Txt color={selected ? palette.accentText : palette.text} style={styles.flex} variant="callout">
                    {copy.modes[name].title}
                  </Txt>
                  {selected ? <Icon color={palette.accentText} name="check-circle" filled size={18} /> : null}
                </>
              ) : (
                <>
                  <View style={styles.modeTop}>
                    <Icon
                      color={selected ? palette.accentText : palette.text2}
                      filled={selected}
                      name={MODE_ICONS[name]}
                      size={22}
                    />
                    {selected ? <Icon color={palette.accentText} name="check-circle" filled size={18} /> : null}
                  </View>
                  {/* What a mode switches on is read from the switches below; the hint is for screen readers. */}
                  <ModeTitle color={selected ? palette.accentText : palette.text} key={copy.modes[name].title}>
                    {copy.modes[name].title}
                  </ModeTitle>
                </>
              )}
            </Pressable>
          )
        })}
      </View>
      <Card>
        {FEATURE_KEYS.map((key) => {
          const blocked = key === 'swap' && !features.money
          const on = blocked ? false : features[key]
          return (
            <Row
              key={key}
              leading={
                <View style={[styles.featureIcon, { backgroundColor: on ? palette.accentTint : palette.sunken }]}>
                  <Icon
                    color={on ? palette.accentText : palette.text3}
                    filled={on}
                    name={FEATURE_ICONS[key]}
                    size={20}
                  />
                </View>
              }
              subtitle={blocked ? copy.needsMoney : copy.features[key].hint}
              subtitleLines={0}
              title={copy.features[key].title}
              titleLines={2}
              trailing={
                <Toggle
                  accessibilityLabel={copy.features[key].title}
                  disabled={blocked}
                  onChange={(value) => change(key, value)}
                  value={on}
                />
              }
            />
          )
        })}
        <View style={styles.startTab}>
          <Txt tone="secondary" variant="subhead">
            {copy.startTab}
          </Txt>
          <Segmented items={startTabs} onSelect={setStartTab} selected={selectedStart} />
        </View>
      </Card>
      <Sheet onClose={() => setAskMoneyOff(false)} open={askMoneyOff} title={copy.moneyOffTitle}>
        <MoneyOffBody
          onConfirm={() => {
            setAskMoneyOff(false)
            setFeature('money', false)
          }}
          onKeep={() => setAskMoneyOff(false)}
        />
      </Sheet>
    </>
  )
}

function MoneyOffBody({ onConfirm, onKeep }: { onConfirm: () => void; onKeep: () => void }) {
  const copy = useCopy(SETTINGS_COPY)
  const palette = useSheetPalette()
  return (
    <View style={styles.sheetBody}>
      <View style={[styles.sheetNote, { backgroundColor: palette.sunken }]}>
        <Icon color={palette.accentText} name="shield-check" size={22} />
        <Txt color={palette.text2} style={styles.flex} variant="body">
          {copy.moneyOffBody}
        </Txt>
      </View>
      <Button onPress={onKeep}>{copy.moneyOffKeep}</Button>
      <Button kind="ghost" onPress={onConfirm}>
        {copy.moneyOffConfirm}
      </Button>
    </View>
  )
}

const TITLE = textStyle('callout')
const SMALLEST_TITLE = 0.75

/**
 * A mode name in its tile. A third of the phone's width is narrow, and some languages have one long word there
 * ("мессенджер", "komunikator", "Arkadaşlar"): rather than break such a word in the middle, the title steps down in
 * size until every line ends between words (DECISIONS G-12). Never below three quarters of the callout size.
 */
function ModeTitle({ children, color }: { children: string; color: string }) {
  const [scale, setScale] = useState(1)
  const size = (TITLE.fontSize ?? 16) * scale
  return (
    <Txt
      color={color}
      numberOfLines={2}
      onTextLayout={({ nativeEvent }) => {
        const lines = nativeEvent.lines
        const brokeInsideWord = lines.some(
          (line, index) =>
            index < lines.length - 1 &&
            /[\p{L}\p{N}]$/u.test(line.text) &&
            /^[\p{L}\p{N}]/u.test(lines[index + 1].text),
        )
        if (brokeInsideWord && scale > SMALLEST_TITLE) setScale(Math.max(SMALLEST_TITLE, scale - 0.05))
      }}
      style={scale < 1 ? { fontSize: size, lineHeight: Math.round((TITLE.lineHeight ?? 22) * scale) } : null}
      variant="callout"
    >
      {children}
    </Txt>
  )
}

const styles = StyleSheet.create({
  featureIcon: { alignItems: 'center', borderRadius: radius.sm, height: 40, justifyContent: 'center', width: 40 },
  flex: { flex: 1 },
  mode: {
    borderRadius: radius.card,
    borderWidth: 1,
    flexBasis: '46%',
    flexGrow: 1,
    gap: space[1],
    minHeight: 96,
    padding: space[3],
  },
  modeStacked: { alignItems: 'center', flex: 0, flexBasis: 'auto', flexDirection: 'row', gap: space[3], minHeight: 56 },
  modeTop: { alignItems: 'center', flexDirection: 'row', justifyContent: 'space-between', marginBottom: space[1] },
  modes: { flexDirection: 'row', flexWrap: 'wrap', gap: space[2] },
  modesStacked: { flexDirection: 'column' },
  sheetBody: { gap: space[3] },
  sheetNote: { borderRadius: radius.sm, flexDirection: 'row', gap: space[3], padding: space[4] },
  startTab: { gap: space[2], marginTop: space[3] },
})
