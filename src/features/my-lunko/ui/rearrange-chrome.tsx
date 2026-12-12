import { type ReactNode, useEffect, useMemo, useState } from 'react'
import { AccessibilityInfo, LayoutAnimation, PanResponder, Pressable, ScrollView, StyleSheet, View } from 'react-native'

import { LENS_COPY } from '@/features/lens/lens-copy'
import { useLunkoPosition } from '@/features/my-lunko/data-access/features-store'
import {
  exitRearrangeMode,
  hideRearrangeBarItem,
  moveRearrangeBarItem,
  moveRearrangeBarPlacement,
  resetRearrangeLayout,
  restoreHiddenEntry,
  undoRearrangeChange,
  useCanUndoRearrange,
  useHiddenLayoutEntries,
  useResolvedBar,
} from '@/features/my-lunko/data-access/layout-store'
import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import {
  BAR_PLACEMENTS,
  type BarItemId,
  type ChatsBlockId,
  type HiddenLayoutEntry,
  type LunkoBlockId,
  type MoneyBlockId,
  type RearrangeScreenId,
} from '@/features/my-lunko/util/layout'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { useCopy } from '@/i18n/language'
import { Button } from '@/ui/button'
import { tapHaptic } from '@/ui/haptics'
import { Icon, type IconName } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { Row } from '@/ui/row'
import { Sheet } from '@/ui/sheet'
import { panelStyle } from '@/ui/surface'
import { Txt } from '@/ui/text'

// Shared chrome for on-screen Rearrange mode («Переставити», T-176, DECISIONS P-21 (3), C-98;
// docs/MY_LUNKO.md §§66–80, §141, §145):
// - `RearrangeTopBar`: Reset («Скинути») · Rearrange («Переставити») · Done («Готово»).
// - `RearrangeBlockFrame`: dashed accent outline, vertical drag gesture when system reduced motion is
//   off, explicit 48 dp Move Up / Move Down buttons (always accessible for TalkBack & reduced motion),
//   and an optional Hide (`eye-slash`) button omitted on core non-hideable blocks (`Мої кошти`, `Збережене`, `Лінза`).
// - `RearrangeBarDock`: Undo bar («Скасувати»), bar edge placement switcher + drag-to-edge, and per-item
//   reorder & hide controls (never hiding `chats`).
// - `HiddenItemsSheet`: 1-tap restore for any hidden bar item or screen block.

const ITEM_ICON: Record<BarItemId, IconName> = {
  channels: 'megaphone',
  chats: 'chats-circle',
  lunko: 'sparkle',
  market: 'chart-line-up',
  menu: 'list',
  moments: 'sparkle',
  money: 'wallet',
  rooms: 'microphone',
  saved: 'bookmark-simple',
}

export function useReduceMotion(): boolean {
  const [reduceMotion, setReduceMotion] = useState(false)
  useEffect(() => {
    let mounted = true
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(Boolean(enabled))
      })
      .catch(() => undefined)
    const sub = AccessibilityInfo.addEventListener('reduceMotionChanged', (enabled) => {
      if (mounted) setReduceMotion(Boolean(enabled))
    })
    return () => {
      mounted = false
      sub.remove()
    }
  }, [])
  return reduceMotion
}

export function animateRearrangeStep(reduceMotion: boolean) {
  if (!reduceMotion) {
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut)
  }
}

export function RearrangeTopBar({ trailing }: { trailing?: ReactNode }) {
  const myCopy = useCopy(MY_LUNKO_COPY)
  const palette = usePalette()
  const reduceMotion = useReduceMotion()

  return (
    <View style={[styles.topBar, { borderBottomColor: palette.border }]}>
      <Pressable
        accessibilityLabel={myCopy.resetConfirmAction}
        accessibilityRole="button"
        hitSlop={6}
        onPress={() => {
          tapHaptic()
          animateRearrangeStep(reduceMotion)
          resetRearrangeLayout()
        }}
        style={({ pressed }) => [styles.topBtn, pressed ? styles.pressed : null]}
      >
        <Txt tone="secondary" variant="callout" weight={600}>
          {myCopy.resetConfirmAction}
        </Txt>
      </Pressable>

      <Txt
        accessibilityRole="header"
        align="center"
        numberOfLines={1}
        style={styles.flex}
        variant="callout"
        weight={700}
      >
        {myCopy.rearrange.title}
      </Txt>

      <View style={styles.topRight}>
        {trailing}
        <Pressable
          accessibilityLabel={myCopy.custom.done}
          accessibilityRole="button"
          hitSlop={6}
          onPress={() => {
            tapHaptic()
            exitRearrangeMode()
          }}
          style={({ pressed }) => [styles.topBtn, pressed ? styles.pressed : null]}
        >
          <Txt color={palette.accentText} variant="callout" weight={700}>
            {myCopy.custom.done}
          </Txt>
        </Pressable>
      </View>
    </View>
  )
}

export function RearrangeBlockFrame({
  canHide,
  canMoveDown,
  canMoveUp,
  children,
  label,
  onHide,
  onMoveDown,
  onMoveUp,
}: {
  label: string
  canMoveUp: boolean
  canMoveDown: boolean
  canHide: boolean
  onMoveUp: () => void
  onMoveDown: () => void
  onHide?: () => void
  children: ReactNode
}) {
  const myCopy = useCopy(MY_LUNKO_COPY)
  const palette = usePalette()
  const reduceMotion = useReduceMotion()

  const dragResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          !reduceMotion && Math.abs(gesture.dy) > 16 && Math.abs(gesture.dy) > Math.abs(gesture.dx) * 1.3,
        onPanResponderRelease: (_evt, gesture) => {
          if (reduceMotion) return
          if (gesture.dy <= -36 && canMoveUp) {
            tapHaptic()
            animateRearrangeStep(false)
            onMoveUp()
          } else if (gesture.dy >= 36 && canMoveDown) {
            tapHaptic()
            animateRearrangeStep(false)
            onMoveDown()
          }
        },
      }),
    [canMoveDown, canMoveUp, onMoveDown, onMoveUp, reduceMotion],
  )

  return (
    <View
      style={[
        styles.blockFrame,
        {
          backgroundColor: alpha(palette.surface, 0.94),
          borderColor: palette.accent,
        },
      ]}
    >
      <View
        style={[styles.blockToolbar, { borderBottomColor: alpha(palette.accent, 0.22) }]}
        {...(!reduceMotion ? dragResponder.panHandlers : {})}
      >
        <View style={styles.gripTitle}>
          <Icon color={palette.accentText} name="arrows-down-up" size={16} />
          <Txt color={palette.accentText} numberOfLines={1} style={styles.flex} variant="subhead" weight={700}>
            {label}
          </Txt>
        </View>
        <View style={styles.blockControls}>
          <Pressable
            accessibilityLabel={`${label}: ${myCopy.rearrange.moveUp}`}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canMoveUp }}
            disabled={!canMoveUp}
            onPress={() => {
              tapHaptic()
              animateRearrangeStep(reduceMotion)
              onMoveUp()
            }}
            style={({ pressed }) => [
              styles.ctlBtn,
              !canMoveUp ? styles.disabledBtn : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <Icon color={canMoveUp ? palette.text : palette.text3} name="arrow-up" size={18} />
          </Pressable>
          <Pressable
            accessibilityLabel={`${label}: ${myCopy.rearrange.moveDown}`}
            accessibilityRole="button"
            accessibilityState={{ disabled: !canMoveDown }}
            disabled={!canMoveDown}
            onPress={() => {
              tapHaptic()
              animateRearrangeStep(reduceMotion)
              onMoveDown()
            }}
            style={({ pressed }) => [
              styles.ctlBtn,
              !canMoveDown ? styles.disabledBtn : null,
              pressed ? styles.pressed : null,
            ]}
          >
            <Icon color={canMoveDown ? palette.text : palette.text3} name="arrow-down" size={18} />
          </Pressable>
          {canHide && onHide ? (
            <Pressable
              accessibilityLabel={`${label}: ${myCopy.rearrange.hide}`}
              accessibilityRole="button"
              onPress={() => {
                tapHaptic()
                animateRearrangeStep(reduceMotion)
                onHide()
              }}
              style={({ pressed }) => [styles.ctlBtn, pressed ? styles.pressed : null]}
            >
              <Icon color={palette.text2} name="eye-slash" size={18} />
            </Pressable>
          ) : null}
        </View>
      </View>
      <View pointerEvents="none" style={styles.blockBody}>
        {children}
      </View>
    </View>
  )
}

export function RearrangeBarDock({ bottomOffset = 0 }: { bottomOffset?: number }) {
  const myCopy = useCopy(MY_LUNKO_COPY)
  const settingsCopy = useCopy(SETTINGS_COPY)
  const lensCopy = useCopy(LENS_COPY)
  const lunkoPosition = useLunkoPosition()
  const palette = usePalette()
  const resolved = useResolvedBar()
  const canUndo = useCanUndoRearrange()
  const reduceMotion = useReduceMotion()

  const edgeResponder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gesture) =>
          !reduceMotion && (Math.abs(gesture.dy) > 36 || Math.abs(gesture.dx) > 48),
        onPanResponderRelease: (_evt, gesture) => {
          if (reduceMotion) return
          if (gesture.dy < -64) {
            tapHaptic()
            moveRearrangeBarPlacement('top')
          } else if (gesture.dx < -64) {
            tapHaptic()
            moveRearrangeBarPlacement('side')
          } else if (gesture.dy > 64) {
            tapHaptic()
            moveRearrangeBarPlacement(resolved.placement === 'bottom' ? 'island' : 'bottom')
          }
        },
      }),
    [reduceMotion, resolved.placement],
  )

  function itemLabel(item: BarItemId): string {
    if (item === 'chats') return settingsCopy.tabs.chats
    if (item === 'money') return settingsCopy.tabs.money
    if (item === 'lunko') return lunkoPosition === 'off' ? lensCopy.title : settingsCopy.tabs.lunko
    if (item === 'menu') return settingsCopy.tabs.menu
    return myCopy.sections[item].title
  }

  return (
    <View
      style={[
        styles.dock,
        panelStyle(palette, 3),
        {
          backgroundColor: palette.raised,
          borderColor: palette.accent,
          marginBottom: bottomOffset,
        },
      ]}
      {...(!reduceMotion ? edgeResponder.panHandlers : {})}
    >
      {canUndo ? (
        <View style={[styles.undoRow, { backgroundColor: palette.accentTint }]}>
          <Icon color={palette.accentText} name="arrow-clockwise" size={16} />
          <Txt color={palette.accentText} numberOfLines={1} style={styles.flex} variant="subhead" weight={600}>
            {myCopy.rearrange.changed}
          </Txt>
          <Pressable
            accessibilityLabel={myCopy.rearrange.undo}
            accessibilityRole="button"
            hitSlop={6}
            onPress={() => {
              tapHaptic()
              animateRearrangeStep(reduceMotion)
              undoRearrangeChange()
            }}
            style={({ pressed }) => [styles.undoBtn, { backgroundColor: palette.accent, opacity: pressed ? 0.84 : 1 }]}
          >
            <Txt color={palette.onAccent} variant="caption" weight={700}>
              {myCopy.rearrange.undo}
            </Txt>
          </Pressable>
        </View>
      ) : null}

      <View style={styles.edgeRow}>
        {BAR_PLACEMENTS.map((place) => {
          const active = resolved.placement === place
          return (
            <Pressable
              accessibilityLabel={myCopy.layouts[place].title}
              accessibilityRole="radio"
              accessibilityState={{ checked: active }}
              key={place}
              onPress={() => {
                tapHaptic()
                animateRearrangeStep(reduceMotion)
                moveRearrangeBarPlacement(place)
              }}
              style={[
                styles.edgePill,
                active
                  ? { backgroundColor: palette.accent, borderColor: palette.accent }
                  : { backgroundColor: palette.surface, borderColor: palette.border },
              ]}
            >
              <Txt
                adjustsFontSizeToFit
                color={active ? palette.onAccent : palette.text}
                numberOfLines={1}
                variant="caption"
                weight={700}
              >
                {myCopy.layouts[place].title}
              </Txt>
            </Pressable>
          )
        })}
      </View>

      {resolved.items.length > 0 ? (
        <ScrollView contentContainerStyle={styles.barItemsRow} horizontal showsHorizontalScrollIndicator={false}>
          {resolved.items.map((item, idx) => {
            const label = itemLabel(item)
            const canLeft = idx > 0
            const canRight = idx < resolved.items.length - 1
            // Chats never hide on the bar (`MY_LUNKO.md` §71); keep at least 1 item or allow Menu to move to header.
            const canHideItem = item !== 'chats' && (resolved.items.length > 2 || item === 'menu')
            return (
              <View
                key={item}
                style={[styles.barItemChip, { backgroundColor: palette.surface, borderColor: palette.border }]}
              >
                <Pressable
                  accessibilityLabel={`${label}: ${myCopy.custom.moveUp}`}
                  accessibilityRole="button"
                  disabled={!canLeft}
                  hitSlop={4}
                  onPress={() => {
                    tapHaptic()
                    animateRearrangeStep(reduceMotion)
                    moveRearrangeBarItem(item, -1)
                  }}
                  style={[styles.miniCtl, !canLeft ? styles.disabledBtn : null]}
                >
                  <Icon color={canLeft ? palette.text : palette.text3} name="caret-left" size={14} />
                </Pressable>
                <Icon color={palette.accentText} name={ITEM_ICON[item]} size={15} />
                <Txt numberOfLines={1} variant="caption" weight={700}>
                  {label}
                </Txt>
                <Pressable
                  accessibilityLabel={`${label}: ${myCopy.custom.moveDown}`}
                  accessibilityRole="button"
                  disabled={!canRight}
                  hitSlop={4}
                  onPress={() => {
                    tapHaptic()
                    animateRearrangeStep(reduceMotion)
                    moveRearrangeBarItem(item, 1)
                  }}
                  style={[styles.miniCtl, !canRight ? styles.disabledBtn : null]}
                >
                  <Icon color={canRight ? palette.text : palette.text3} name="caret-right" size={14} />
                </Pressable>
                {canHideItem ? (
                  <Pressable
                    accessibilityLabel={`${label}: ${myCopy.rearrange.hide}`}
                    accessibilityRole="button"
                    hitSlop={4}
                    onPress={() => {
                      tapHaptic()
                      animateRearrangeStep(reduceMotion)
                      hideRearrangeBarItem(item)
                    }}
                    style={styles.miniCtl}
                  >
                    <Icon color={palette.text2} name="eye-slash" size={14} />
                  </Pressable>
                ) : null}
              </View>
            )
          })}
        </ScrollView>
      ) : null}
    </View>
  )
}

export function HiddenItemsSheet({ onClose, open }: { open: boolean; onClose: () => void }) {
  const myCopy = useCopy(MY_LUNKO_COPY)
  const settingsCopy = useCopy(SETTINGS_COPY)
  const moneyCopy = useCopy(MONEY_COPY)
  const lensCopy = useCopy(LENS_COPY)
  const lunkoPosition = useLunkoPosition()
  const palette = usePalette()
  const entries = useHiddenLayoutEntries()

  function describeEntry(entry: HiddenLayoutEntry): { icon: IconName; subtitle: string; title: string } {
    if (entry.kind === 'bar') {
      const title =
        entry.item === 'money'
          ? settingsCopy.tabs.money
          : entry.item === 'lunko'
            ? lunkoPosition === 'off'
              ? lensCopy.title
              : settingsCopy.tabs.lunko
            : entry.item === 'menu'
              ? settingsCopy.tabs.menu
              : myCopy.sections[entry.item].title
      return {
        icon: ITEM_ICON[entry.item],
        subtitle: myCopy.custom.barItems,
        title,
      }
    }
    const screenName =
      entry.screen === 'chats'
        ? settingsCopy.tabs.chats
        : entry.screen === 'money'
          ? settingsCopy.tabs.money
          : lunkoPosition === 'off'
            ? lensCopy.title
            : settingsCopy.tabs.lunko

    const blockTitle =
      entry.blockId === 'moments'
        ? myCopy.sections.moments.title
        : entry.blockId === 'filters'
          ? myCopy.rearrange.blocks.filters
          : entry.blockId === 'saved'
            ? myCopy.sections.saved.title
            : entry.blockId === 'funds'
              ? moneyCopy.myFunds
              : entry.blockId === 'quick'
                ? myCopy.rearrange.blocks.quick
                : entry.blockId === 'market'
                  ? myCopy.sections.market.title
                  : entry.blockId === 'activity'
                    ? myCopy.rearrange.blocks.activity
                    : entry.blockId === 'lens'
                      ? lensCopy.title
                      : myCopy.rearrange.blocks.hints

    const blockIcon: IconName =
      entry.blockId === 'moments'
        ? 'sparkle'
        : entry.blockId === 'filters'
          ? 'faders'
          : entry.blockId === 'quick'
            ? 'arrows-down-up'
            : entry.blockId === 'market'
              ? 'chart-line-up'
              : entry.blockId === 'activity'
                ? 'clock'
                : 'smiley-wink'

    return {
      icon: blockIcon,
      subtitle: screenName,
      title: blockTitle,
    }
  }

  return (
    <Sheet onClose={onClose} open={open} title={myCopy.rearrange.hiddenTitle}>
      {entries.length === 0 ? (
        <Txt tone="secondary" variant="body">
          {myCopy.rearrange.hiddenEmpty}
        </Txt>
      ) : (
        <View style={styles.sheetList}>
          {entries.map((entry) => {
            const key = entry.kind === 'bar' ? `bar:${entry.item}` : `block:${entry.screen}:${entry.blockId}`
            const info = describeEntry(entry)
            return (
              <Row
                key={key}
                leading={
                  <View style={[styles.hiddenIcon, { backgroundColor: palette.sunken }]}>
                    <Icon color={palette.text2} name={info.icon} size={20} />
                  </View>
                }
                subtitle={info.subtitle}
                subtitleLines={0}
                title={info.title}
                titleLines={2}
                trailing={
                  <Button
                    kind="secondary"
                    onPress={() => {
                      tapHaptic()
                      restoreHiddenEntry(entry)
                    }}
                    size="small"
                  >
                    {myCopy.rearrange.restore}
                  </Button>
                }
              />
            )
          })}
        </View>
      )}
    </Sheet>
  )
}

export function blockTitleFor(
  screen: RearrangeScreenId,
  blockId: ChatsBlockId | MoneyBlockId | LunkoBlockId,
  copies: {
    myCopy: (typeof MY_LUNKO_COPY)['en']
    moneyCopy?: (typeof MONEY_COPY)['en']
    lensCopy?: (typeof LENS_COPY)['en']
  },
): string {
  const { myCopy, moneyCopy, lensCopy } = copies
  if (screen === 'chats') {
    if (blockId === 'moments') return myCopy.sections.moments.title
    if (blockId === 'filters') return myCopy.rearrange.blocks.filters
    return myCopy.sections.saved.title
  }
  if (screen === 'money') {
    if (blockId === 'funds') return moneyCopy?.myFunds ?? 'My funds'
    if (blockId === 'quick') return myCopy.rearrange.blocks.quick
    if (blockId === 'market') return myCopy.sections.market.title
    return myCopy.rearrange.blocks.activity
  }
  if (blockId === 'lens') return lensCopy?.title ?? 'Lens'
  return myCopy.rearrange.blocks.hints
}

const styles = StyleSheet.create({
  barItemChip: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    minHeight: 40,
    paddingHorizontal: space[2],
  },
  barItemsRow: {
    flexDirection: 'row',
    gap: space[2],
    paddingVertical: 2,
  },
  blockBody: {
    padding: space[2],
  },
  blockControls: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  blockFrame: {
    borderRadius: radius.card,
    borderStyle: 'dashed',
    borderWidth: 1.5,
    overflow: 'hidden',
  },
  blockToolbar: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    minHeight: 48,
    paddingLeft: space[3],
    paddingRight: space[1],
  },
  ctlBtn: {
    alignItems: 'center',
    height: 48,
    justifyContent: 'center',
    width: 44,
  },
  disabledBtn: {
    opacity: 0.32,
  },
  dock: {
    borderRadius: radius.card,
    borderStyle: 'dashed',
    borderWidth: 1.5,
    gap: space[2],
    marginHorizontal: space[3],
    marginTop: space[2],
    padding: space[2] + 2,
  },
  edgePill: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 38,
    paddingHorizontal: space[1],
  },
  edgeRow: {
    flexDirection: 'row',
    gap: space[1] + 2,
  },
  flex: { flex: 1 },
  gripTitle: {
    alignItems: 'center',
    flex: 1,
    flexDirection: 'row',
    gap: space[2],
  },
  hiddenIcon: {
    alignItems: 'center',
    borderRadius: radius.sm,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  miniCtl: {
    alignItems: 'center',
    height: 36,
    justifyContent: 'center',
    width: 28,
  },
  pressed: { opacity: 0.72 },
  sheetList: { gap: space[1] },
  topBar: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: space[2],
    minHeight: 52,
    paddingHorizontal: space[1],
  },
  topBtn: {
    alignItems: 'center',
    height: 48,
    justifyContent: 'center',
    minWidth: 64,
    paddingHorizontal: space[2],
  },
  topRight: {
    alignItems: 'center',
    flexDirection: 'row',
  },
  undoBtn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    justifyContent: 'center',
    minHeight: 34,
    paddingHorizontal: space[3],
  },
  undoRow: {
    alignItems: 'center',
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: space[2],
    minHeight: 44,
    paddingHorizontal: space[3],
    paddingVertical: 4,
  },
})
