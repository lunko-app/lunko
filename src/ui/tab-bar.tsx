import { useStore } from '@nanostores/react'
import { useRouter, useSegments } from 'expo-router'
import type { BottomTabBarProps } from 'expo-router/js-tabs'
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { Keyboard, PanResponder, Pressable, ScrollView, StyleSheet, useWindowDimensions, View } from 'react-native'
import Animated, {
  FadeIn,
  SlideInDown,
  SlideInLeft,
  SlideInUp,
  SlideOutDown,
  SlideOutLeft,
  SlideOutUp,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { useUnreadChatsCount } from '@/features/chats/data-access/unread-count'
import { LENS_COPY } from '@/features/lens/lens-copy'
import { useLunkoPosition } from '@/features/my-lunko/data-access/features-store'
import {
  enterRearrangeMode,
  exitRearrangeMode,
  markFirstChatReplySeen,
  setChatDeckView,
  useChatDeckView,
  useRearrangeMode,
  useResolvedBar,
} from '@/features/my-lunko/data-access/layout-store'
import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import { RearrangeBarDock, useReduceMotion } from '@/features/my-lunko/ui/rearrange-chrome'
import { dragOpensBar, handleArrow } from '@/features/my-lunko/util/bar-fold'
import { type BarItemId, type BarPlacement, CHAT_FILTERS, type ChatFilterId } from '@/features/my-lunko/util/layout'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useCopy } from '@/i18n/language'
import { foldBar, setBarAutoHide, showBar, useBarFolded } from '@/ui/bar-fold'
import { tapHaptic } from '@/ui/haptics'
import { Icon, type IconName } from '@/ui/icon'
import { alpha, layout, motion, type Palette, radius, setChromeInsets, space, usePalette } from '@/ui/look'
import { LunkoMark } from '@/ui/mark'
import { $screenLocked } from '@/ui/screen-locked'
import { Txt } from '@/ui/text'

// Unified navigation bar in 4 placements — Bottom, Island, Top, Side — plus Custom order, labels
// and horizontal section swipe. With «Hides» (My LUNKO › Layout › Bar) the bar folds into a small handle with an
// arrow on its own edge: a tap or a drag from the handle brings it back, a pick, a drag towards the edge or a list
// scrolled down folds it again. The handle carries the count of what is new and stays the way into Menu.
// Every interactive target is >= 48 × 48 dp and carries an accessibilityLabel even without visible
// labels (`Island`, `Side`).

export { markFirstChatReplySeen }

const ROUTE_FOR_CORE: Record<'chats' | 'money' | 'lunko' | 'menu', string> = {
  chats: 'chats',
  lunko: 'lunko',
  menu: 'settings',
  money: '(wallet)',
}

const ITEM_ICON: Record<Exclude<BarItemId, 'lunko'>, IconName> = {
  channels: 'megaphone',
  chats: 'chats-circle',
  market: 'chart-line-up',
  menu: 'list',
  moments: 'sparkle',
  money: 'wallet',
  rooms: 'microphone',
  saved: 'bookmark-simple',
}

const FILTER_ICON: Record<ChatFilterId, IconName> = {
  all: 'chats-circle',
  channels: 'megaphone',
  groups: 'users-three',
  personal: 'user-circle',
  rooms: 'microphone',
}

function useKeyboardShown(): boolean {
  const [shown, setShown] = useState(() => Keyboard.isVisible?.() ?? false)
  useEffect(() => {
    const show = Keyboard.addListener('keyboardDidShow', () => setShown(true))
    const hide = Keyboard.addListener('keyboardDidHide', () => setShown(false))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])
  return shown
}

function barLook(palette: Palette) {
  if (palette.dark) {
    return {
      backgroundColor: palette.surface,
      borderColor: alpha(palette.text, 0.09),
      boxShadow: `0px -8px 28px -12px ${alpha(palette.glow, 0.35)}`,
    }
  }
  return {
    backgroundColor: palette.surface,
    borderColor: palette.border,
    boxShadow: '0px -6px 20px -10px #4C2FA024',
  }
}

function islandLook(palette: Palette) {
  if (palette.dark) {
    return {
      backgroundColor: alpha(palette.raised, 0.96),
      borderColor: alpha(palette.glow, 0.32),
      boxShadow: `0px 10px 30px -8px ${alpha(palette.glow, 0.5)}`,
    }
  }
  return {
    backgroundColor: alpha(palette.surface, 0.97),
    borderColor: palette.borderStrong,
    boxShadow: '0px 10px 26px -8px #4C2FA02E',
  }
}

/** 3-line 48 × 48 dp Menu entry shown in a screen's header when the bar is hidden or Menu is off-bar. */
export function HeaderMenuButton() {
  const router = useRouter()
  const palette = usePalette()
  const settingsCopy = useCopy(SETTINGS_COPY)
  const unread = useUnreadChatsCount()
  const resolved = useResolvedBar()
  const showBadge = resolved.chatsInMenu && unread > 0

  return (
    <Pressable
      accessibilityLabel={settingsCopy.tabs.menu}
      accessibilityRole="button"
      hitSlop={4}
      onLongPress={() => {
        tapHaptic()
        enterRearrangeMode()
      }}
      onPress={() => router.navigate('/settings')}
      style={({ pressed }) => [
        styles.headerMenuBtn,
        {
          backgroundColor: palette.surface,
          borderColor: palette.border,
          opacity: pressed ? 0.78 : 1,
        },
      ]}
    >
      <Icon color={palette.text} name="list" size={22} />
      {showBadge ? (
        <View style={[styles.smallBadge, { backgroundColor: palette.danger, borderColor: palette.surface }]}>
          <Txt color={palette.onDanger} style={styles.badgeText} variant="caption">
            {String(unread)}
          </Txt>
        </View>
      ) : null}
    </Pressable>
  )
}

export function TabBar({ descriptors, emitter, insets, navigateToTab, state }: BottomTabBarProps) {
  const palette = usePalette()
  const router = useRouter()
  const keyboardShown = useKeyboardShown()
  const segments = useSegments()
  const resolved = useResolvedBar()
  const rearrangeMode = useRearrangeMode()
  const lunkoPosition = useLunkoPosition()
  const deckView = useChatDeckView()
  const unreadChats = useUnreadChatsCount()
  const settingsCopy = useCopy(SETTINGS_COPY)
  const lensCopy = useCopy(LENS_COPY)
  const myCopy = useCopy(MY_LUNKO_COPY)
  const barFolded = useBarFolded()
  const reduceMotion = useReduceMotion()

  const focusedRoute = state.routes[state.index]
  const focusedOptions = descriptors[focusedRoute.key].options
  const hiddenByScreen = StyleSheet.flatten(focusedOptions.tabBarStyle)?.display === 'none'
  // A screen opened inside a tab (a chat, an asset, a swap, My LUNKO) takes the whole height & width.
  const nested = segments.length > 1
  const keyboardOpen = keyboardShown && (Keyboard.isVisible?.() ?? true)
  const hidden = hiddenByScreen || keyboardOpen || nested || resolved.barHidden
  // Rearrange needs the bar in view, so it never sits folded there.
  const folded = resolved.autoHide && barFolded && !rearrangeMode
  const bottomEdge = resolved.placement === 'bottom' || resolved.placement === 'island'
  const foldResponder = useMemo(() => foldDrag(resolved.placement), [resolved.placement])

  useEffect(() => {
    if (nested && rearrangeMode) {
      exitRearrangeMode()
    }
  }, [nested, rearrangeMode])

  useEffect(() => {
    setBarAutoHide(resolved.autoHide && !nested && !hiddenByScreen)
  }, [hiddenByScreen, nested, resolved.autoHide])

  useEffect(() => {
    const topConsumed = !hidden && !folded && resolved.placement === 'top'
    const islandExtra =
      !hidden && !folded && resolved.placement === 'island'
        ? layout.islandHeight + Math.max(insets.bottom, space[3])
        : 0
    // The folded handle floats over the screen: the end of a list must still scroll clear of it.
    const handleExtra = !hidden && folded && bottomEdge ? layout.barHandleTouch + Math.max(insets.bottom, space[2]) : 0
    // The folded top handle sits in a slim band under the status bar; the screen starts below it, so a header's
    // buttons never sit under the handle. Its 48 dp touch zone ends inside the header's own top padding.
    const topOverlay = !hidden && folded && resolved.placement === 'top' ? layout.barHandleTouch - space[2] : 0
    const rearrangeExtra = rearrangeMode && !nested ? 168 : 0
    setChromeInsets({ bottomOverlay: islandExtra + handleExtra + rearrangeExtra, topConsumed, topOverlay })
  }, [bottomEdge, folded, hidden, insets.bottom, nested, rearrangeMode, resolved.placement])

  useEffect(
    () => () => {
      setChromeInsets({ bottomOverlay: 0, topConsumed: false, topOverlay: 0 })
    },
    [],
  )

  if (hidden) return null

  function newLabel(): string | undefined {
    const count = unreadChats > 0 ? unreadChats : 0
    return count > 0 ? myCopy.walletOnly.newMessages(count) : undefined
  }

  if (folded) {
    const news = newLabel()
    return (
      <BarHandle
        animate={!reduceMotion}
        badge={unreadChats > 0 ? unreadChats : undefined}
        bottomInset={insets.bottom}
        label={news ? `${myCopy.barHandle.show}, ${news}` : myCopy.barHandle.show}
        onLongPress={() => {
          showBar()
          enterRearrangeMode()
        }}
        placement={resolved.placement}
        topInset={insets.top}
      />
    )
  }

  // In «Hides» the open bar slides in from its edge and back out (none of it with reduced motion), and a drag towards
  // its edge folds it. With TalkBack a pick folds it too, and the handle is a button that brings it back.
  const slide = resolved.autoHide && !reduceMotion
  const entering = slide
    ? (resolved.placement === 'top' ? SlideInUp : resolved.placement === 'side' ? SlideInLeft : SlideInDown).duration(
        motion.duration.base,
      )
    : undefined
  const exiting = slide
    ? (resolved.placement === 'top'
        ? SlideOutUp
        : resolved.placement === 'side'
          ? SlideOutLeft
          : SlideOutDown
      ).duration(motion.duration.fast)
    : undefined
  // In Rearrange the open bar is a place to move things, so it has neither the grabber nor the fold drag.
  const foldable = resolved.autoHide && !rearrangeMode
  const foldProps = foldable ? foldResponder.panHandlers : {}
  const grabber = foldable ? (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={[
        resolved.placement === 'side'
          ? styles.grabberSide
          : resolved.placement === 'top'
            ? styles.grabberUnderTop
            : styles.grabberOverBottom,
        { backgroundColor: palette.borderStrong },
      ]}
    />
  ) : null

  function labelFor(item: BarItemId): string {
    switch (item) {
      case 'chats':
        return settingsCopy.tabs.chats
      case 'money':
        return settingsCopy.tabs.money
      case 'lunko':
        return lunkoPosition === 'off' ? lensCopy.title : settingsCopy.tabs.lunko
      case 'menu':
        return settingsCopy.tabs.menu
      default:
        return myCopy.sections[item].title
    }
  }

  function isItemFocused(item: BarItemId): boolean {
    const routeName = focusedRoute.name
    if (routeName === 'chats') {
      if (
        (deckView === 'channels' || deckView === 'rooms' || deckView === 'saved' || deckView === 'moments') &&
        resolved.items.includes(deckView)
      ) {
        return item === deckView
      }
      return item === 'chats'
    }
    if (routeName === '(wallet)') return item === 'money'
    if (routeName === 'lunko') return item === 'lunko'
    if (routeName === 'settings') return item === 'menu'
    return false
  }

  function badgeFor(item: BarItemId): number | undefined {
    if (item === 'chats' && unreadChats > 0) return unreadChats
    if (item === 'menu' && resolved.chatsInMenu && unreadChats > 0) return unreadChats
    return undefined
  }

  function renderItemIcon(item: BarItemId, color: string, focused: boolean, size = 24) {
    if (item === 'lunko') {
      if (lunkoPosition === 'off') {
        return <Icon color={color} filled={focused} name="scan" size={size} />
      }
      return <LunkoMark quiet={!focused} size={size} />
    }
    if (item === 'menu') {
      return <Icon color={color} name="list" size={size} />
    }
    return <Icon color={color} filled={focused} name={ITEM_ICON[item]} size={size} />
  }

  function activateCoreTab(targetRouteName: string) {
    const target = state.routes.find((r) => r.name === targetRouteName)
    if (!target) return
    const focused = target.key === focusedRoute.key
    const event = emitter.emit({ canPreventDefault: true, target: target.key, type: 'tabPress' })
    if (!focused && !event.defaultPrevented) {
      navigateToTab(target.key)
    }
  }

  function onPressItem(item: BarItemId) {
    pickItem(item)
    // In «Hides» the bar opened to go somewhere; once there it folds back.
    if (resolved.autoHide) foldBar()
  }

  function pickItem(item: BarItemId) {
    tapHaptic()
    if (item === 'market') {
      router.push('/market')
      return
    }
    if (item === 'channels' || item === 'rooms' || item === 'saved' || item === 'moments') {
      setChatDeckView(item)
      activateCoreTab('chats')
      return
    }
    if (item === 'chats') {
      setChatDeckView('all')
    }
    activateCoreTab(ROUTE_FOR_CORE[item])
  }

  function onLongPressBar() {
    tapHaptic()
    enterRearrangeMode()
  }

  const rearrangeOutline = rearrangeMode
    ? {
        borderColor: palette.accent,
        borderStyle: 'dashed' as const,
        borderWidth: 1.5,
      }
    : null

  if (resolved.placement === 'island') {
    return (
      <Animated.View
        entering={entering}
        exiting={exiting}
        pointerEvents="box-none"
        style={[styles.islandHost, { bottom: Math.max(insets.bottom, space[3]) }]}
      >
        <View role="tablist" style={[styles.islandPill, islandLook(palette), rearrangeOutline]} {...foldProps}>
          {resolved.items.map((item) => {
            const focused = isItemFocused(item)
            const color = focused ? palette.accentText : palette.text2
            return (
              <IslandItem
                badge={badgeFor(item)}
                focused={focused}
                icon={renderItemIcon(item, color, focused, 23)}
                key={item}
                label={labelFor(item)}
                onLongPress={onLongPressBar}
                onPress={() => onPressItem(item)}
              />
            )
          })}
        </View>
      </Animated.View>
    )
  }

  if (resolved.placement === 'top') {
    const onMenu = focusedRoute.name === 'settings'
    const menuBadge = badgeFor('menu')
    return (
      <Animated.View
        entering={entering}
        exiting={exiting}
        style={[
          styles.topWrap,
          {
            backgroundColor: palette.surface,
            borderBottomColor: rearrangeMode ? palette.accent : palette.border,
            borderBottomWidth: rearrangeMode ? 1.5 : StyleSheet.hairlineWidth,
            paddingTop: insets.top,
          },
        ]}
        {...foldProps}
      >
        <View style={styles.topHeaderRow}>
          <View style={styles.topBrand}>
            <LunkoMark size={22} />
            <Txt variant="title3" weight={800}>
              lunko
              <Txt color={palette.brand.lime} variant="title3" weight={800}>
                .
              </Txt>
            </Txt>
          </View>
          <Pressable
            accessibilityLabel={settingsCopy.tabs.menu}
            accessibilityRole="tab"
            accessibilityState={{ selected: onMenu }}
            onLongPress={onLongPressBar}
            onPress={() => onPressItem('menu')}
            style={[styles.topMenuButton, onMenu ? { backgroundColor: palette.accentTint } : null]}
          >
            <Icon color={onMenu ? palette.accentText : palette.text} name="list" size={22} />
            {menuBadge !== undefined ? (
              <View style={[styles.smallBadge, { backgroundColor: palette.danger, borderColor: palette.surface }]}>
                <Txt color={palette.onDanger} style={styles.badgeText} variant="caption">
                  {String(menuBadge)}
                </Txt>
              </View>
            ) : null}
          </Pressable>
        </View>
        <View role="tablist" style={styles.topStrip}>
          {resolved.items.map((item) => {
            const focused = isItemFocused(item)
            const color = focused ? palette.accentText : palette.text2
            const badge = badgeFor(item)
            return (
              <Pressable
                accessibilityLabel={labelFor(item)}
                accessibilityRole="tab"
                accessibilityState={{ selected: focused }}
                key={item}
                onLongPress={onLongPressBar}
                onPress={() => onPressItem(item)}
                style={[styles.topTab, focused ? { backgroundColor: palette.accentTint } : null]}
              >
                {renderItemIcon(item, color, focused, 19)}
                <Txt
                  adjustsFontSizeToFit
                  color={color}
                  numberOfLines={1}
                  variant="subhead"
                  weight={focused ? 700 : 500}
                >
                  {labelFor(item)}
                </Txt>
                {badge !== undefined ? (
                  <View style={[styles.inlineBadge, { backgroundColor: palette.danger }]}>
                    <Txt color={palette.onDanger} style={styles.badgeText} variant="caption">
                      {String(badge)}
                    </Txt>
                  </View>
                ) : null}
              </Pressable>
            )
          })}
        </View>
        {grabber}
      </Animated.View>
    )
  }

  if (resolved.placement === 'side') {
    const primaryItems = resolved.items.filter((item) => item !== 'menu')
    const menuFocused = isItemFocused('menu')
    const menuColor = menuFocused ? palette.accentText : palette.text2
    const menuBadge = badgeFor('menu')

    return (
      <Animated.View
        entering={entering}
        exiting={exiting}
        role="tablist"
        style={[
          styles.sideRail,
          {
            backgroundColor: palette.surface,
            borderRightColor: rearrangeMode ? palette.accent : palette.border,
            borderRightWidth: rearrangeMode ? 1.5 : StyleSheet.hairlineWidth,
            paddingBottom: Math.max(insets.bottom, space[2]),
            paddingTop: insets.top + space[2],
          },
        ]}
        {...foldProps}
      >
        {grabber}
        <ScrollView contentContainerStyle={styles.sideScroll} showsVerticalScrollIndicator={false}>
          {primaryItems.map((item) => {
            const focused = isItemFocused(item)
            const color = focused ? palette.accentText : palette.text2
            return (
              <SideRailButton
                badge={badgeFor(item)}
                focused={focused}
                icon={renderItemIcon(item, color, focused, 22)}
                key={item}
                label={labelFor(item)}
                onLongPress={onLongPressBar}
                onPress={() => onPressItem(item)}
                showLabel={resolved.showLabels}
              />
            )
          })}

          {!resolved.chatsInMenu ? (
            <>
              <View style={[styles.sideDivider, { backgroundColor: palette.border }]} />
              {CHAT_FILTERS.map((filterId) => {
                const active = focusedRoute.name === 'chats' && deckView === filterId
                const color = active ? palette.accentText : palette.text3
                return (
                  <Pressable
                    accessibilityLabel={myCopy.filters[filterId]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    key={`filter-${filterId}`}
                    onPress={() => {
                      tapHaptic()
                      setChatDeckView(filterId)
                      activateCoreTab('chats')
                    }}
                    style={[styles.sideFilterBtn, active ? { backgroundColor: palette.accentTint } : null]}
                  >
                    <Icon color={color} filled={active} name={FILTER_ICON[filterId]} size={18} />
                  </Pressable>
                )
              })}
            </>
          ) : null}
        </ScrollView>

        <SideRailButton
          badge={menuBadge}
          focused={menuFocused}
          icon={renderItemIcon('menu', menuColor, menuFocused, 22)}
          label={labelFor('menu')}
          onLongPress={onLongPressBar}
          onPress={() => onPressItem('menu')}
          showLabel={resolved.showLabels}
        />
      </Animated.View>
    )
  }

  return (
    <Animated.View
      entering={entering}
      exiting={exiting}
      role="tablist"
      style={[
        styles.bar,
        barLook(palette),
        { borderTopColor: barLook(palette).borderColor, paddingBottom: insets.bottom },
        rearrangeOutline,
      ]}
      {...foldProps}
    >
      {grabber}
      {resolved.items.map((item) => {
        const focused = isItemFocused(item)
        const color = focused ? palette.accentText : palette.text2
        return (
          <TabItem
            badge={badgeFor(item)}
            focused={focused}
            icon={renderItemIcon(item, color, focused, 24)}
            key={item}
            label={labelFor(item)}
            onLongPress={onLongPressBar}
            onPress={() => onPressItem(item)}
            showLabel={resolved.showLabels}
          />
        )
      })}
    </Animated.View>
  )
}

function openFromHandle() {
  tapHaptic()
  showBar()
}

/** A drag on the open bar towards its own edge folds it (taps on its items stay taps). */
function foldDrag(placement: BarPlacement) {
  const towardEdge = (dx: number, dy: number, min: number) => dragOpensBar(placement, -dx, -dy, min)
  return PanResponder.create({
    onMoveShouldSetPanResponder: (_evt, gesture) => towardEdge(gesture.dx, gesture.dy, 12),
    onPanResponderRelease: (_evt, gesture) => {
      if (towardEdge(gesture.dx, gesture.dy, layout.autoHideScrollDelta)) foldBar()
    },
  })
}

/**
 * The folded bar: a small pill with an arrow on the bar's own edge, centred along it. A tap or a drag away from the
 * edge brings the bar back; a long press opens Rearrange. Its touch zone is at least 48 dp, and it carries the count
 * of what is new, so the way into Menu and the news stay in view.
 */
function BarHandle({
  animate,
  badge,
  bottomInset,
  label,
  onLongPress,
  placement,
  topInset,
}: {
  animate: boolean
  badge?: number
  bottomInset: number
  label: string
  onLongPress: () => void
  placement: BarPlacement
  topInset: number
}) {
  const palette = usePalette()
  const side = placement === 'side'
  // A long press opens Rearrange only once the finger is up: the handle gives way to the bar then, and a view that
  // goes away under a finger still pressing would swallow the next tap.
  const heldLong = useRef(false)
  // The responder lives as long as the placement does.
  const pull = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (_evt, gesture) => dragOpensBar(placement, gesture.dx, gesture.dy, 8),
        onPanResponderRelease: (_evt, gesture) => {
          if (dragOpensBar(placement, gesture.dx, gesture.dy, layout.autoHideScrollDelta / 2)) openFromHandle()
        },
      }),
    [placement],
  )
  const host =
    placement === 'top'
      ? [styles.handleHostRow, { top: topInset }]
      : side
        ? styles.handleHostSide
        : [styles.handleHostRow, { bottom: Math.max(bottomInset, space[2]) + space[1] }]
  const look = palette.dark
    ? {
        backgroundColor: alpha(palette.raised, 0.96),
        borderColor: alpha(palette.glow, 0.32),
        boxShadow: `0px 6px 18px -6px ${alpha(palette.glow, 0.5)}`,
      }
    : {
        backgroundColor: alpha(palette.surface, 0.97),
        borderColor: palette.borderStrong,
        boxShadow: '0px 6px 16px -6px #4C2FA02E',
      }

  return (
    <Animated.View
      entering={animate ? FadeIn.duration(motion.duration.fast) : undefined}
      pointerEvents="box-none"
      style={host}
    >
      <View {...pull.panHandlers}>
        <Pressable
          accessibilityLabel={label}
          accessibilityRole="button"
          onLongPress={() => {
            heldLong.current = true
            tapHaptic()
          }}
          onPress={openFromHandle}
          onPressOut={() => {
            if (!heldLong.current) return
            heldLong.current = false
            onLongPress()
          }}
          style={side ? styles.handleTouchSide : styles.handleTouchRow}
        >
          <View style={[side ? styles.handlePillSide : styles.handlePillRow, look]}>
            <Icon color={palette.text2} name={handleArrow(placement, true)} size={16} />
          </View>
          {badge !== undefined ? (
            <View
              style={[
                styles.smallBadge,
                side ? styles.handleBadgeSide : styles.handleBadgeRow,
                { backgroundColor: palette.danger, borderColor: palette.surface },
              ]}
            >
              <Txt color={palette.onDanger} style={styles.badgeText} variant="caption">
                {String(badge)}
              </Txt>
            </View>
          ) : null}
        </Pressable>
      </View>
    </Animated.View>
  )
}

function TabItem({
  badge,
  focused,
  icon,
  label,
  onLongPress,
  onPress,
  showLabel,
}: {
  badge?: string | number
  focused: boolean
  icon: ReactNode
  label: string
  onLongPress: () => void
  onPress: () => void
  showLabel: boolean
}) {
  const palette = usePalette()
  const lit = useSharedValue(focused ? 1 : 0)
  useEffect(() => {
    lit.value = focused ? withSpring(1, motion.spring.snappy) : withTiming(0, { duration: motion.duration.fast })
  }, [focused, lit])
  const pillStyle = useAnimatedStyle(() => ({
    opacity: lit.value,
    transform: [{ scaleX: 0.6 + 0.4 * lit.value }],
  }))
  const color = focused ? palette.accentText : palette.text2

  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      onLongPress={onLongPress}
      onPress={onPress}
      style={styles.item}
    >
      <View style={styles.iconBox}>
        <Animated.View
          style={[
            styles.pill,
            {
              backgroundColor: palette.accentTint,
              boxShadow: `0px 4px 16px -6px ${alpha(palette.glow, palette.dark ? 0.7 : 0.45)}`,
            },
            pillStyle,
          ]}
        />
        {icon}
        {badge !== undefined ? (
          <View style={[styles.badge, { backgroundColor: palette.danger, borderColor: palette.surface }]}>
            <Txt color={palette.onDanger} style={styles.badgeText} variant="caption">
              {String(badge)}
            </Txt>
          </View>
        ) : null}
      </View>
      {showLabel ? (
        <Txt adjustsFontSizeToFit color={color} numberOfLines={1} variant="caption">
          {label}
        </Txt>
      ) : null}
    </Pressable>
  )
}

function IslandItem({
  badge,
  focused,
  icon,
  label,
  onLongPress,
  onPress,
}: {
  badge?: string | number
  focused: boolean
  icon: ReactNode
  label: string
  onLongPress: () => void
  onPress: () => void
}) {
  const palette = usePalette()
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      onLongPress={onLongPress}
      onPress={onPress}
      style={[
        styles.islandItem,
        focused
          ? {
              backgroundColor: palette.accentTint,
              boxShadow: `0px 4px 14px -6px ${alpha(palette.glow, palette.dark ? 0.65 : 0.4)}`,
            }
          : null,
      ]}
    >
      {icon}
      {badge !== undefined ? (
        <View style={[styles.smallBadge, { backgroundColor: palette.danger, borderColor: palette.surface }]}>
          <Txt color={palette.onDanger} style={styles.badgeText} variant="caption">
            {String(badge)}
          </Txt>
        </View>
      ) : null}
    </Pressable>
  )
}

function SideRailButton({
  badge,
  focused,
  icon,
  label,
  onLongPress,
  onPress,
  showLabel,
}: {
  badge?: string | number
  focused: boolean
  icon: ReactNode
  label: string
  onLongPress: () => void
  onPress: () => void
  showLabel: boolean
}) {
  const palette = usePalette()
  const color = focused ? palette.accentText : palette.text2
  return (
    <Pressable
      accessibilityLabel={label}
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      onLongPress={onLongPress}
      onPress={onPress}
      style={[styles.sideBtn, focused ? { backgroundColor: palette.accentTint } : null]}
    >
      {icon}
      {showLabel ? (
        <Txt adjustsFontSizeToFit color={color} numberOfLines={1} style={styles.sideLabel} variant="caption">
          {label}
        </Txt>
      ) : null}
      {badge !== undefined ? (
        <View style={[styles.smallBadge, { backgroundColor: palette.danger, borderColor: palette.surface }]}>
          <Txt color={palette.onDanger} style={styles.badgeText} variant="caption">
            {String(badge)}
          </Txt>
        </View>
      ) : null}
    </Pressable>
  )
}

/**
 * Horizontal swipe switcher between top-level sections when enabled (`Top` preset or `Custom` swipe). Never captures
 * touches starting within `swipeEdgeGuard` (28 dp) of screen edges so
 * Android's system back gesture always wins.
 */
export function TabSwipeFrame({ children, signedIn }: { children: ReactNode; signedIn: boolean }) {
  const resolved = useResolvedBar()
  const rearrangeMode = useRearrangeMode()
  const segments = useSegments()
  const router = useRouter()
  const { width } = useWindowDimensions()
  const nested = segments.length > 1
  // Under the app lock a swipe must not change the tab behind it.
  const screenLocked = useStore($screenLocked)
  const active = signedIn && !nested && !rearrangeMode && !screenLocked && resolved.swipeTabs && !resolved.barHidden

  const navigableItems = useMemo(
    () =>
      resolved.items.filter(
        (id): id is 'chats' | 'money' | 'lunko' | 'menu' =>
          id === 'chats' || id === 'money' || id === 'lunko' || id === 'menu',
      ),
    [resolved.items],
  )

  const currentRoot: 'chats' | 'money' | 'lunko' | 'menu' =
    segments[0] === 'chats'
      ? 'chats'
      : segments[0] === 'lunko'
        ? 'lunko'
        : segments[0] === 'settings'
          ? 'menu'
          : 'money'

  const responder = useMemo(
    () =>
      PanResponder.create({
        onMoveShouldSetPanResponder: (evt, gesture) => {
          if (!active || navigableItems.length < 2) return false
          const startX = evt.nativeEvent.pageX - gesture.dx
          if (startX < layout.swipeEdgeGuard || startX > width - layout.swipeEdgeGuard) return false
          return Math.abs(gesture.dx) > 28 && Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.65
        },
        onPanResponderRelease: (_evt, gesture) => {
          if (!active || navigableItems.length < 2) return
          const idx = navigableItems.indexOf(currentRoot)
          if (idx < 0) return
          const goNext = gesture.dx < -54 || gesture.vx < -0.45
          const goPrev = gesture.dx > 54 || gesture.vx > 0.45
          const nextIdx = goNext ? idx + 1 : goPrev ? idx - 1 : idx
          if (nextIdx < 0 || nextIdx >= navigableItems.length || nextIdx === idx) return
          const nextTab = navigableItems[nextIdx]
          tapHaptic()
          const href =
            nextTab === 'chats'
              ? '/chats'
              : nextTab === 'money'
                ? '/(wallet)'
                : nextTab === 'lunko'
                  ? '/lunko'
                  : '/settings'
          router.navigate(href)
        },
      }),
    [active, currentRoot, navigableItems, router, width],
  )

  return (
    <View style={styles.swipeHost} {...(active ? responder.panHandlers : {})}>
      {children}
      {signedIn && !nested && rearrangeMode ? <RearrangeFloatingDock /> : null}
    </View>
  )
}

function RearrangeFloatingDock() {
  const resolved = useResolvedBar()
  const insets = useSafeAreaInsets()
  const safeBottom = Math.max(insets.bottom, space[3])
  const bottomOffset = resolved.barHidden
    ? safeBottom + space[2]
    : resolved.placement === 'bottom'
      ? layout.tabBarHeight + insets.bottom + space[2]
      : resolved.placement === 'island'
        ? layout.islandHeight + safeBottom + space[2]
        : safeBottom + space[2]
  const leftOffset = !resolved.barHidden && resolved.placement === 'side' ? layout.sideRailWidth : 0

  return (
    <View pointerEvents="box-none" style={[styles.rearrangeDockHost, { bottom: bottomOffset, left: leftOffset }]}>
      <RearrangeBarDock />
    </View>
  )
}

const styles = StyleSheet.create({
  badge: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 2,
    height: 20,
    justifyContent: 'center',
    minWidth: 20,
    paddingHorizontal: 4,
    position: 'absolute',
    right: 4,
    top: -4,
  },
  badgeText: { fontSize: 11, lineHeight: 13 },
  grabberOverBottom: {
    borderRadius: radius.pill,
    height: 4,
    left: '50%',
    marginLeft: -14,
    position: 'absolute',
    top: 2,
    width: 28,
  },
  grabberSide: {
    borderRadius: radius.pill,
    height: 28,
    marginTop: -14,
    position: 'absolute',
    right: 2,
    top: '50%',
    width: 4,
  },
  grabberUnderTop: {
    borderRadius: radius.pill,
    bottom: 1,
    height: 4,
    left: '50%',
    marginLeft: -14,
    position: 'absolute',
    width: 28,
  },
  handleBadgeRow: { right: 0, top: 2 },
  handleBadgeSide: { right: 2, top: 0 },
  handleHostRow: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 30,
  },
  handleHostSide: {
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    top: 0,
    zIndex: 30,
  },
  handlePillRow: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    height: layout.barHandleThickness,
    justifyContent: 'center',
    width: layout.barHandleLength,
  },
  handlePillSide: {
    alignItems: 'center',
    borderBottomRightRadius: radius.pill,
    borderLeftWidth: 0,
    borderTopRightRadius: radius.pill,
    borderWidth: 1,
    height: layout.barHandleLength,
    justifyContent: 'center',
    width: layout.barHandleThickness,
  },
  handleTouchRow: {
    alignItems: 'center',
    height: layout.barHandleTouch,
    justifyContent: 'center',
    width: layout.barHandleLength + space[6],
  },
  handleTouchSide: {
    alignItems: 'flex-start',
    height: layout.barHandleLength + space[6],
    justifyContent: 'center',
    width: layout.barHandleTouch,
  },
  bar: {
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    minHeight: layout.tabBarHeight,
    paddingHorizontal: space[2],
    paddingTop: space[2],
  },
  headerMenuBtn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  iconBox: { alignItems: 'center', height: 32, justifyContent: 'center', width: 64 },
  inlineBadge: {
    alignItems: 'center',
    borderRadius: radius.pill,
    height: 18,
    justifyContent: 'center',
    minWidth: 18,
    paddingHorizontal: 5,
  },
  islandHost: {
    alignItems: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 30,
  },
  islandItem: {
    alignItems: 'center',
    borderRadius: radius.pill,
    height: layout.islandItemHeight,
    justifyContent: 'center',
    width: layout.islandItemWidth,
  },
  islandPill: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[1],
    height: layout.islandHeight,
    paddingHorizontal: space[2],
  },
  item: { alignItems: 'center', flex: 1, gap: 2, justifyContent: 'center', minHeight: 56 },
  pill: { borderRadius: radius.pill, height: 32, position: 'absolute', width: 60 },
  rearrangeDockHost: {
    left: 0,
    position: 'absolute',
    right: 0,
    zIndex: 40,
  },
  sideBtn: {
    alignItems: 'center',
    borderRadius: radius.sm,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: 2,
    paddingVertical: 4,
    width: 48,
  },
  sideDivider: {
    height: 1,
    marginVertical: space[1],
    width: 32,
  },
  sideFilterBtn: {
    alignItems: 'center',
    borderRadius: radius.sm,
    height: 44,
    justifyContent: 'center',
    width: 44,
  },
  sideLabel: { fontSize: 10, lineHeight: 12, marginTop: 2 },
  sideRail: {
    alignItems: 'center',
    borderRightWidth: StyleSheet.hairlineWidth,
    justifyContent: 'space-between',
    width: layout.sideRailWidth,
  },
  sideScroll: {
    alignItems: 'center',
    gap: space[1],
    paddingBottom: space[2],
  },
  smallBadge: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 2,
    height: 18,
    justifyContent: 'center',
    minWidth: 18,
    paddingHorizontal: 3,
    position: 'absolute',
    right: -2,
    top: -2,
  },
  swipeHost: { flex: 1 },
  topBrand: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[2],
  },
  topHeaderRow: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
    minHeight: 48,
    paddingLeft: space.screenGutter,
    paddingRight: space[2],
  },
  topMenuButton: {
    alignItems: 'center',
    borderRadius: radius.pill,
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  topStrip: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[1],
    minHeight: layout.topBarHeight,
    paddingBottom: space[1],
    paddingHorizontal: space[3],
  },
  topTab: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flex: 1,
    flexDirection: 'row',
    gap: space[1] + 2,
    justifyContent: 'center',
    minHeight: 44,
    paddingHorizontal: space[2],
  },
  topWrap: {
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
})
