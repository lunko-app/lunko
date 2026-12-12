import { StyleSheet, View } from 'react-native'

import { LENS_COPY } from '@/features/lens/lens-copy'
import { useLunkoPosition } from '@/features/my-lunko/data-access/features-store'
import { useResolvedBar } from '@/features/my-lunko/data-access/layout-store'
import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import type { BarItemId, BarPlacement } from '@/features/my-lunko/util/layout'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useCopy } from '@/i18n/language'
import { ChatBackground, useChatOnPhotoScrim } from '@/ui/chat-background'
import { Icon, type IconName } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { LunkoMark } from '@/ui/mark'
import { panelStyle } from '@/ui/surface'
import { MessageTxt, Txt } from '@/ui/text'

// Non-scrolling live preview sample at the top of "My LUNKO" (MY_LUNKO §15, §123) and its compact
// cousin inside the Menu entry card (MY_LUNKO §13). Built from the same ChatBackground, MessageTxt,
// Icon and palette tokens as real screens so what the sample shows matches the app pixel-for-pixel.

const MINI_ICON: Record<Exclude<BarItemId, 'lunko'>, IconName> = {
  channels: 'megaphone',
  chats: 'chats-circle',
  market: 'chart-line-up',
  menu: 'list',
  moments: 'sparkle',
  money: 'wallet',
  rooms: 'microphone',
  saved: 'bookmark-simple',
}

export function MyLunkoLiveSample({ compact = false }: { compact?: boolean }) {
  const palette = usePalette()
  const resolved = useResolvedBar()
  const lunkoPosition = useLunkoPosition()
  const onPhotoScrim = useChatOnPhotoScrim()
  const myCopy = useCopy(MY_LUNKO_COPY)
  const settingsCopy = useCopy(SETTINGS_COPY)
  const lensCopy = useCopy(LENS_COPY)

  const sampleWidth = compact ? 96 : 340
  const sampleHeight = compact ? 76 : 184
  const placement: BarPlacement = resolved.placement
  const previewItems = resolved.items.slice(0, 4)

  function labelFor(item: BarItemId): string {
    if (item === 'chats') return settingsCopy.tabs.chats
    if (item === 'money') return settingsCopy.tabs.money
    if (item === 'lunko') return lunkoPosition === 'off' ? lensCopy.title : settingsCopy.tabs.lunko
    if (item === 'menu') return settingsCopy.tabs.menu
    return myCopy.sections[item].title
  }

  function renderMiniIcon(item: BarItemId, active: boolean, size: number) {
    const color = active ? palette.accentText : palette.text2
    if (item === 'lunko') {
      return lunkoPosition === 'off' ? (
        <Icon color={color} filled={active} name="scan" size={size} />
      ) : (
        <LunkoMark quiet={!active} size={size} />
      )
    }
    if (item === 'menu') {
      return <Icon color={color} name="list" size={size} />
    }
    return <Icon color={color} filled={active} name={MINI_ICON[item]} size={size} />
  }

  if (compact) {
    return (
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          styles.compactFrame,
          {
            backgroundColor: palette.canvas,
            borderColor: alpha(palette.accentFill, 0.38),
          },
        ]}
      >
        <ChatBackground heightOverride={sampleHeight} widthOverride={sampleWidth} />
        <View style={styles.compactRow}>
          {placement === 'side' && !resolved.barHidden ? (
            <View style={[styles.compactSide, { backgroundColor: palette.surface, borderRightColor: palette.border }]}>
              <View style={[styles.compactDot, { backgroundColor: palette.accent }]} />
              <View style={[styles.compactDot, { backgroundColor: palette.text3 }]} />
              <View style={[styles.compactDot, { backgroundColor: palette.text3 }]} />
            </View>
          ) : null}
          <View style={styles.compactBody}>
            {placement === 'top' && !resolved.barHidden ? (
              <View
                style={[styles.compactTopBar, { backgroundColor: palette.surface, borderBottomColor: palette.border }]}
              >
                <View style={[styles.compactPill, { backgroundColor: palette.accentTint }]} />
                <View style={[styles.compactDot, { backgroundColor: palette.text3 }]} />
              </View>
            ) : null}
            <View style={styles.compactChatArea}>
              <View style={[styles.compactBubbleIn, { backgroundColor: palette.bubbleIn }]} />
              <View style={[styles.compactBubbleOut, { backgroundColor: palette.bubbleOut }]} />
            </View>
            {!resolved.barHidden && placement === 'bottom' ? (
              <View
                style={[styles.compactBottomBar, { backgroundColor: palette.surface, borderTopColor: palette.border }]}
              >
                <View style={[styles.compactPill, { backgroundColor: palette.accentTint }]} />
                <View style={[styles.compactDot, { backgroundColor: palette.text3 }]} />
                <View style={[styles.compactDot, { backgroundColor: palette.text3 }]} />
              </View>
            ) : null}
            {!resolved.barHidden && placement === 'island' ? (
              <View
                style={[styles.compactIsland, { backgroundColor: palette.surface, borderColor: palette.borderStrong }]}
              >
                <View style={[styles.compactDot, { backgroundColor: palette.accent }]} />
                <View style={[styles.compactDot, { backgroundColor: palette.text3 }]} />
                <View style={[styles.compactDot, { backgroundColor: palette.text3 }]} />
              </View>
            ) : null}
          </View>
        </View>
      </View>
    )
  }

  const miniBar = resolved.barHidden ? null : (
    <View
      style={
        placement === 'island'
          ? [styles.sampleIsland, { backgroundColor: alpha(palette.surface, 0.96), borderColor: palette.borderStrong }]
          : placement === 'top'
            ? [styles.sampleTopStrip, { backgroundColor: palette.surface, borderBottomColor: palette.border }]
            : [styles.sampleBottomBar, { backgroundColor: palette.surface, borderTopColor: palette.border }]
      }
    >
      {previewItems.map((item, idx) => {
        const active = idx === 0
        return (
          <View
            key={item}
            style={[
              styles.sampleTab,
              placement === 'island' ? styles.sampleIslandTab : null,
              active ? { backgroundColor: palette.accentTint } : null,
            ]}
          >
            {renderMiniIcon(item, active, 15)}
            {resolved.showLabels && placement !== 'island' ? (
              <Txt
                color={active ? palette.accentText : palette.text2}
                numberOfLines={1}
                style={styles.sampleTabLabel}
                variant="caption"
              >
                {labelFor(item)}
              </Txt>
            ) : null}
          </View>
        )
      })}
    </View>
  )

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.sampleOuter, panelStyle(palette, 2), { backgroundColor: palette.canvas }]}
    >
      <View style={styles.sampleRow}>
        {placement === 'side' && !resolved.barHidden ? (
          <View style={[styles.sampleSideRail, { backgroundColor: palette.surface, borderRightColor: palette.border }]}>
            {previewItems
              .filter((item) => item !== 'menu')
              .slice(0, 3)
              .map((item, idx) => {
                const active = idx === 0
                return (
                  <View
                    key={item}
                    style={[styles.sampleSideBtn, active ? { backgroundColor: palette.accentTint } : null]}
                  >
                    {renderMiniIcon(item, active, 15)}
                  </View>
                )
              })}
            <View style={[styles.sampleSideBtn, styles.sampleSideMenu]}>{renderMiniIcon('menu', false, 15)}</View>
          </View>
        ) : null}

        <View style={styles.sampleMain}>
          <ChatBackground heightOverride={sampleHeight} widthOverride={sampleWidth} />

          <View
            style={[
              styles.sampleHeader,
              {
                backgroundColor: onPhotoScrim ? alpha(palette.surface, 0.92) : alpha(palette.surface, 0.84),
                borderBottomColor: palette.border,
              },
            ]}
          >
            <View style={[styles.sampleAvatar, { backgroundColor: palette.accentTint }]}>
              <Txt color={palette.accentText} style={styles.sampleAvatarText} variant="caption" weight={700}>
                {myCopy.sample.peerName.slice(0, 1)}
              </Txt>
            </View>
            <Txt numberOfLines={1} style={styles.flex} variant="subhead" weight={700}>
              {myCopy.sample.peerName}
            </Txt>
            {resolved.menuInHeader ? <Icon color={palette.text} name="list" size={16} /> : null}
          </View>

          {placement === 'top' ? miniBar : null}

          <View style={styles.sampleMessages}>
            <View
              style={[
                styles.sampleBubble,
                styles.sampleIn,
                {
                  backgroundColor: palette.bubbleIn,
                  borderColor: palette.dark ? 'transparent' : palette.border,
                },
              ]}
            >
              <MessageTxt color={palette.bubbleText} numberOfLines={2} variant="subhead">
                {myCopy.sample.incoming}
              </MessageTxt>
              <Txt align="right" color={palette.bubbleMeta} style={styles.sampleTime} tabular variant="caption">
                {myCopy.sample.timeIn}
              </Txt>
            </View>

            <View style={[styles.sampleBubble, styles.sampleOut, { backgroundColor: palette.bubbleOut }]}>
              <MessageTxt color={palette.bubbleText} numberOfLines={2} variant="subhead">
                {myCopy.sample.outgoing}
              </MessageTxt>
              <Txt align="right" color={palette.bubbleMeta} style={styles.sampleTime} tabular variant="caption">
                {myCopy.sample.timeOut}
              </Txt>
            </View>
          </View>

          {placement === 'bottom' || placement === 'island' ? miniBar : null}
        </View>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  compactBody: { flex: 1, justifyContent: 'space-between' },
  compactBottomBar: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    height: 15,
    justifyContent: 'space-around',
    paddingHorizontal: 6,
  },
  compactBubbleIn: {
    alignSelf: 'flex-start',
    borderRadius: 6,
    height: 12,
    width: '62%',
  },
  compactBubbleOut: {
    alignSelf: 'flex-end',
    borderRadius: 6,
    height: 12,
    width: '56%',
  },
  compactChatArea: {
    flex: 1,
    gap: 5,
    justifyContent: 'center',
    paddingHorizontal: 7,
  },
  compactDot: { borderRadius: 3, height: 6, width: 6 },
  compactFrame: {
    borderRadius: radius.sm,
    borderWidth: 1,
    height: 72,
    overflow: 'hidden',
    width: 88,
  },
  compactIsland: {
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 6,
    height: 14,
    marginBottom: 4,
    paddingHorizontal: 8,
  },
  compactPill: { borderRadius: 4, height: 7, width: 16 },
  compactRow: { flex: 1, flexDirection: 'row' },
  compactSide: {
    alignItems: 'center',
    borderRightWidth: StyleSheet.hairlineWidth,
    gap: 6,
    justifyContent: 'center',
    width: 18,
  },
  compactTopBar: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    height: 14,
    paddingHorizontal: 6,
  },
  flex: { flex: 1 },
  sampleAvatar: {
    alignItems: 'center',
    borderRadius: 11,
    height: 22,
    justifyContent: 'center',
    width: 22,
  },
  sampleAvatarText: { fontSize: 11, lineHeight: 13 },
  sampleBottomBar: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    minHeight: 34,
    paddingHorizontal: space[2],
    paddingVertical: 3,
  },
  sampleBubble: {
    borderRadius: 12,
    maxWidth: '82%',
    paddingHorizontal: space[2] + 2,
    paddingVertical: 4,
  },
  sampleHeader: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: space[2],
    minHeight: 32,
    paddingHorizontal: space[3],
  },
  sampleIn: {
    alignSelf: 'flex-start',
    borderBottomLeftRadius: 4,
    borderWidth: 1,
  },
  sampleIsland: {
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 4,
    height: 32,
    marginBottom: 6,
    paddingHorizontal: space[2],
  },
  sampleIslandTab: {
    flex: 0,
    paddingHorizontal: 8,
  },
  sampleMain: {
    flex: 1,
    justifyContent: 'space-between',
    minHeight: 176,
  },
  sampleMessages: {
    flex: 1,
    gap: 6,
    justifyContent: 'center',
    paddingHorizontal: space[3],
    paddingVertical: 8,
  },
  sampleOut: {
    alignSelf: 'flex-end',
    borderBottomRightRadius: 4,
  },
  sampleOuter: {
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  sampleRow: {
    flexDirection: 'row',
  },
  sampleSideBtn: {
    alignItems: 'center',
    borderRadius: 8,
    height: 28,
    justifyContent: 'center',
    width: 28,
  },
  sampleSideMenu: {
    marginTop: 'auto',
  },
  sampleSideRail: {
    alignItems: 'center',
    borderRightWidth: StyleSheet.hairlineWidth,
    gap: 4,
    paddingVertical: 6,
    width: 40,
  },
  sampleTab: {
    alignItems: 'center',
    borderRadius: radius.pill,
    flex: 1,
    flexDirection: 'row',
    gap: 4,
    justifyContent: 'center',
    minHeight: 26,
    paddingHorizontal: 4,
  },
  sampleTabLabel: { fontSize: 10, lineHeight: 12 },
  sampleTime: { fontSize: 9, lineHeight: 11 },
  sampleTopStrip: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 4,
    minHeight: 30,
    paddingHorizontal: space[2],
    paddingVertical: 2,
  },
})
