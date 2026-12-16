import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Image, type ImageSourcePropType, Pressable, ScrollView, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { forgetLocalWallpaper, pickLocalWallpaperPhoto } from '@/adapters/wallpaper/local-wallpaper'
import { LENS_COPY } from '@/features/lens/lens-copy'
import {
  applyMode,
  setFeature,
  setLunkoPosition,
  setStartTab,
  useFeatures,
  useLunkoPosition,
} from '@/features/my-lunko/data-access/features-store'
import {
  enterRearrangeMode,
  moveCustomBarItem,
  resetLayout,
  setBarMode,
  setCustomLabels,
  setCustomPlacement,
  setCustomSwipe,
  setLayoutPreset,
  setSectionPlace,
  toggleCustomBarItem,
  useHiddenLayoutEntries,
  useLayoutChoice,
  useResolvedBar,
} from '@/features/my-lunko/data-access/layout-store'
import { MY_LUNKO_COPY } from '@/features/my-lunko/my-lunko-copy'
import { MyLunkoLiveSample } from '@/features/my-lunko/ui/my-lunko-live-sample'
import { HiddenItemsSheet } from '@/features/my-lunko/ui/rearrange-chrome'
import { BAR_MODES, type BarMode, handleArrow } from '@/features/my-lunko/util/bar-fold'
import {
  chatsInMenuWithCounter,
  currentMode,
  FEATURE_KEYS,
  type FeatureKey,
  type LunkoPosition,
  MODE_NAMES,
  type ModeName,
  type StartTab,
} from '@/features/my-lunko/util/features'
import {
  ALL_BAR_ITEMS,
  BAR_PLACEMENTS,
  type BarItemId,
  customBarSwitch,
  type BarPlacement,
  isBarItemAvailable,
  SECONDARY_SECTIONS,
  SECTION_PLACES,
} from '@/features/my-lunko/util/layout'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { useCopy } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { ChatBackground } from '@/ui/chat-background'
import { Segmented, Toggle } from '@/ui/controls'
import { tapHaptic } from '@/ui/haptics'
import { Icon, type IconName } from '@/ui/icon'
import {
  alpha,
  type BaseChoice,
  effectivePhotoDim,
  ICON_STYLES,
  type IconStyle,
  layout as layoutTokens,
  minPhotoDim,
  paletteFor,
  radius,
  resetLook,
  setBase,
  setIconStyle,
  setPhotoTuning,
  setTextStep,
  setTextWeight,
  setThemeColor,
  setWallpaper,
  setWallpaperPhoto,
  space,
  TEXT_STEPS,
  TEXT_WEIGHTS,
  THEME_NAMES,
  useLook,
  WALLPAPER_NAMES,
  type WallpaperName,
  wallpaperTokens,
} from '@/ui/look'
import { LunkoMark } from '@/ui/mark'
import { Row } from '@/ui/row'
import { InfoButton, Sheet, useSheetPalette } from '@/ui/sheet'
import { Card, SectionTitle, VeilLight } from '@/ui/surface'
import { fontFamily, Txt, useLargeText } from '@/ui/text'

// Dedicated "My LUNKO" screen:
// One home for Look (Theme · Wallpaper · Text · Icons), Layout (Bottom · Island · Top · Side · Custom)
// and Features (4 ready modes, 3 Lunko positions, individual switches). A pinned live preview at the
// top reflects every change immediately without a Save button.

type LookTool = 'theme' | 'wallpaper' | 'text' | 'icons'

const BASES: readonly BaseChoice[] = ['system', 'daylight', 'twilight']
const BLUR_STEPS = [12, 16, 20, 24, 28] as const

const LUNKO_CALM_STILL =
  require('../../../assets/images/lunko/lunko_still_market_calm_1024_v0.2.png') as ImageSourcePropType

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

const LUNKO_POSITIONS: readonly LunkoPosition[] = ['around', 'quiet', 'off']

export function MyLunkoScreen() {
  const router = useRouter()
  const insets = useSafeAreaInsets()
  const settingsCopy = useCopy(SETTINGS_COPY)
  const myCopy = useCopy(MY_LUNKO_COPY)
  const { choice, palette } = useLook()
  const features = useFeatures()
  const lunkoPosition = useLunkoPosition()
  const layoutChoice = useLayoutChoice()
  const resolvedBar = useResolvedBar()
  const largeText = useLargeText()

  const [tool, setTool] = useState<LookTool>('theme')
  const [basePickerOpen, setBasePickerOpen] = useState(false)
  const [customOpen, setCustomOpen] = useState(false)
  const [hiddenOpen, setHiddenOpen] = useState(false)
  const [allFeaturesOpen, setAllFeaturesOpen] = useState(false)
  const [askMoneyOff, setAskMoneyOff] = useState(false)
  const [askReset, setAskReset] = useState(false)
  const hiddenEntries = useHiddenLayoutEntries()

  const activeMode = currentMode(features)

  async function handleSelectWallpaper(name: WallpaperName) {
    tapHaptic()
    if (name !== 'photo') {
      setWallpaper(name)
      return
    }
    if (choice.photoUri) {
      setWallpaper('photo')
      return
    }
    const uri = await pickLocalWallpaperPhoto()
    if (uri) setWallpaperPhoto(uri)
  }

  async function handleReplacePhoto() {
    const uri = await pickLocalWallpaperPhoto()
    if (uri) setWallpaperPhoto(uri)
  }

  function handleRemovePhoto() {
    forgetLocalWallpaper()
    setWallpaperPhoto(null)
  }

  function handleFeatureToggle(key: FeatureKey, on: boolean) {
    if (key === 'money' && !on) {
      setAskMoneyOff(true)
      return
    }
    setFeature(key, on)
  }

  const dimFloor = minPhotoDim(palette.base)
  const dimMax = wallpaperTokens.photo.dimMax
  const dimSteps = [
    dimFloor,
    Math.round((dimFloor + (dimMax - dimFloor) * 0.25) * 100) / 100,
    Math.round((dimFloor + (dimMax - dimFloor) * 0.5) * 100) / 100,
    Math.round((dimFloor + (dimMax - dimFloor) * 0.75) * 100) / 100,
    dimMax,
  ]
  const currentDim = effectivePhotoDim(choice.photoDim, palette.base)

  const baseIcon: IconName = choice.base === 'twilight' ? 'moon' : choice.base === 'daylight' ? 'sun' : 'sparkle'

  return (
    <View style={[styles.screen, { backgroundColor: palette.canvas, paddingTop: insets.top }]}>
      <VeilLight />

      {/* Header + base switcher button */}
      <View style={styles.header}>
        <IconButton accessibilityLabel={myCopy.cancel} icon="caret-left" onPress={() => router.back()} />
        <Txt accessibilityRole="header" numberOfLines={1} style={styles.flex} variant="title2">
          {settingsCopy.myLunko}
        </Txt>
        <Pressable
          accessibilityLabel={settingsCopy.base[choice.base]}
          accessibilityRole="button"
          onPress={() => {
            tapHaptic()
            setBasePickerOpen((v) => !v)
          }}
          style={[
            styles.baseBtn,
            {
              backgroundColor: basePickerOpen ? palette.accentTint : palette.surface,
              borderColor: basePickerOpen ? alpha(palette.accentFill, 0.5) : palette.border,
            },
          ]}
        >
          <Icon color={basePickerOpen ? palette.accentText : palette.text2} name={baseIcon} size={16} />
          <Txt color={basePickerOpen ? palette.accentText : palette.text} variant="subhead" weight={600}>
            {settingsCopy.base[choice.base]}
          </Txt>
        </Pressable>
        <InfoButton body={settingsCopy.myLunkoInfo} title={settingsCopy.myLunko} />
      </View>

      {basePickerOpen ? (
        <View style={styles.baseBar}>
          <Segmented
            items={BASES.map((id) => ({ id, label: settingsCopy.base[id] }))}
            onSelect={(id) => {
              tapHaptic()
              setBase(id)
            }}
            selected={choice.base}
          />
        </View>
      ) : null}

      {/* Pinned non-scrolling live preview sample */}
      <View style={styles.pinnedSample}>
        <MyLunkoLiveSample />
      </View>

      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: Math.max(insets.bottom, space[4]) + space[6] }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {/* 1. LOOK */}
        <SectionTitle>{settingsCopy.look}</SectionTitle>
        <Card style={styles.sectionCard}>
          <View accessibilityRole="tablist" style={[styles.toolTabs, { backgroundColor: palette.sunken }]}>
            {(
              [
                { icon: 'palette' as const, id: 'theme' as const, label: settingsCopy.theme },
                { icon: 'image' as const, id: 'wallpaper' as const, label: myCopy.tools.wallpaper },
                { icon: 'chat-text' as const, id: 'text' as const, label: myCopy.tools.text },
                { icon: 'sparkle' as const, id: 'icons' as const, label: myCopy.tools.icons },
              ] as const
            ).map((item) => {
              const active = tool === item.id
              return (
                <Pressable
                  accessibilityRole="tab"
                  aria-selected={active}
                  key={item.id}
                  onPress={() => {
                    tapHaptic()
                    setTool(item.id)
                  }}
                  style={[
                    styles.toolTab,
                    active
                      ? {
                          backgroundColor: palette.dark ? palette.raised : palette.surface,
                        }
                      : null,
                  ]}
                >
                  <Icon
                    color={active ? palette.accentText : palette.text2}
                    filled={active}
                    name={item.icon}
                    size={16}
                  />
                  <Txt
                    adjustsFontSizeToFit
                    align="center"
                    color={active ? palette.text : palette.text2}
                    numberOfLines={1}
                    style={styles.tileLabel}
                    textBreakStrategy="simple"
                    variant="caption"
                    weight={active ? 700 : 500}
                  >
                    {item.label}
                  </Txt>
                </Pressable>
              )
            })}
          </View>

          {tool === 'theme' ? (
            <View accessibilityRole="radiogroup" style={styles.themeGrid}>
              {THEME_NAMES.map((name) => {
                const selected = choice.theme === name
                const swatch = paletteFor(palette.base, name)
                return (
                  <Pressable
                    accessibilityLabel={settingsCopy.themes[name]}
                    accessibilityRole="radio"
                    aria-checked={selected}
                    key={name}
                    onPress={() => {
                      tapHaptic()
                      setThemeColor(name)
                    }}
                    style={[
                      styles.themeTile,
                      {
                        backgroundColor: selected ? swatch.accentTint : palette.sunken,
                        borderColor: selected ? swatch.accent : palette.border,
                      },
                    ]}
                  >
                    <View
                      style={[
                        styles.swatchCircle,
                        {
                          backgroundColor: swatch.accent,
                          boxShadow: selected ? `0px 4px 12px -3px ${swatch.glow}` : undefined,
                        },
                      ]}
                    >
                      {selected ? <Icon color={swatch.onAccent} name="check" size={16} /> : null}
                    </View>
                    <Txt
                      adjustsFontSizeToFit
                      align="center"
                      color={selected ? swatch.accentText : palette.text}
                      numberOfLines={1}
                      style={styles.tileLabel}
                      textBreakStrategy="simple"
                      variant="caption"
                      weight={selected ? 700 : 500}
                    >
                      {settingsCopy.themes[name]}
                    </Txt>
                  </Pressable>
                )
              })}
            </View>
          ) : null}

          {tool === 'wallpaper' ? (
            <View style={styles.toolPanel}>
              <View accessibilityRole="radiogroup" style={styles.wallpaperGrid}>
                {WALLPAPER_NAMES.map((name) => {
                  const selected = choice.wallpaper === name
                  const needsPhoto = name === 'photo' && !choice.photoUri
                  return (
                    <Pressable
                      accessibilityLabel={myCopy.wallpapers[name]}
                      accessibilityRole="radio"
                      aria-checked={selected}
                      key={name}
                      onPress={() => void handleSelectWallpaper(name)}
                      style={[
                        styles.wallpaperCard,
                        {
                          borderColor: selected ? palette.accent : palette.border,
                        },
                      ]}
                    >
                      <View style={[styles.wallpaperThumb, { backgroundColor: palette.canvas }]}>
                        {needsPhoto ? (
                          <View style={[styles.photoPlaceholder, { backgroundColor: palette.sunken }]}>
                            <Icon color={palette.accentText} name="plus" size={20} />
                          </View>
                        ) : (
                          <ChatBackground
                            heightOverride={60}
                            photoUriOverride={choice.photoUri}
                            wallpaperOverride={name}
                            widthOverride={96}
                          />
                        )}
                        <View style={[styles.thumbBubble, { backgroundColor: palette.bubbleOut }]} />
                        {selected ? (
                          <View style={[styles.selectedCorner, { backgroundColor: palette.accent }]}>
                            <Icon color={palette.onAccent} name="check" size={12} />
                          </View>
                        ) : null}
                      </View>
                      <Txt
                        adjustsFontSizeToFit
                        color={selected ? palette.accentText : palette.text}
                        numberOfLines={1}
                        variant="caption"
                        weight={selected ? 700 : 500}
                      >
                        {myCopy.wallpapers[name]}
                      </Txt>
                    </Pressable>
                  )
                })}
              </View>

              {choice.photoUri ? (
                <View style={[styles.photoControls, { backgroundColor: palette.sunken }]}>
                  <View style={styles.stepperGroup}>
                    <Txt tone="secondary" variant="footnote" weight={600}>
                      {myCopy.photo.blur}
                    </Txt>
                    <View style={styles.stepDotsRow}>
                      {BLUR_STEPS.map((blurVal, idx) => {
                        const active = Math.abs(choice.photoBlur - blurVal) <= 2
                        return (
                          <Pressable
                            accessibilityLabel={`${myCopy.photo.blur} ${idx + 1}`}
                            accessibilityRole="button"
                            aria-selected={active}
                            key={blurVal}
                            onPress={() => {
                              tapHaptic()
                              setPhotoTuning({ blur: blurVal })
                            }}
                            style={[
                              styles.stepPill,
                              active
                                ? { backgroundColor: palette.accent }
                                : { backgroundColor: palette.surface, borderColor: palette.border, borderWidth: 1 },
                            ]}
                          >
                            <Txt color={active ? palette.onAccent : palette.text2} variant="caption" weight={700}>
                              {String(idx + 1)}
                            </Txt>
                          </Pressable>
                        )
                      })}
                    </View>
                  </View>

                  <View style={styles.stepperGroup}>
                    <Txt tone="secondary" variant="footnote" weight={600}>
                      {myCopy.photo.dim}
                    </Txt>
                    <View style={styles.stepDotsRow}>
                      {dimSteps.map((dimVal, idx) => {
                        const active = Math.abs(currentDim - dimVal) <= 0.03
                        return (
                          <Pressable
                            accessibilityLabel={`${myCopy.photo.dim} ${idx + 1}`}
                            accessibilityRole="button"
                            aria-selected={active}
                            key={dimVal}
                            onPress={() => {
                              tapHaptic()
                              setPhotoTuning({ dim: dimVal })
                            }}
                            style={[
                              styles.stepPill,
                              active
                                ? { backgroundColor: palette.accent }
                                : { backgroundColor: palette.surface, borderColor: palette.border, borderWidth: 1 },
                            ]}
                          >
                            <Txt color={active ? palette.onAccent : palette.text2} variant="caption" weight={700}>
                              {`${Math.round(dimVal * 100)}%`}
                            </Txt>
                          </Pressable>
                        )
                      })}
                    </View>
                  </View>

                  <View style={styles.photoBtnRow}>
                    <Button icon="image" kind="secondary" onPress={() => void handleReplacePhoto()} size="small">
                      {myCopy.photo.change}
                    </Button>
                    <Button icon="trash" kind="ghost" onPress={handleRemovePhoto} size="small">
                      {myCopy.photo.remove}
                    </Button>
                  </View>

                  <Txt tone="tertiary" variant="footnote">
                    {myCopy.photo.localOnly}
                  </Txt>
                </View>
              ) : null}
            </View>
          ) : null}

          {tool === 'text' ? (
            <View style={styles.toolPanel}>
              <Txt tone="secondary" variant="subhead">
                {myCopy.text.size}
              </Txt>
              <View accessibilityRole="radiogroup" style={styles.sizeRow}>
                <Txt tone="tertiary" variant="footnote" weight={700}>
                  A
                </Txt>
                {TEXT_STEPS.map((step) => {
                  const selected = choice.textStep === step
                  const pct = Math.round(wallpaperTokens ? [88, 94, 100, 108, 116][step] : 100)
                  return (
                    <Pressable
                      accessibilityLabel={`${myCopy.text.size} ${pct}%`}
                      accessibilityRole="radio"
                      aria-checked={selected}
                      key={step}
                      onPress={() => {
                        tapHaptic()
                        setTextStep(step)
                      }}
                      style={[
                        styles.sizeStepBtn,
                        selected
                          ? { backgroundColor: palette.accent, borderColor: palette.accent }
                          : { backgroundColor: palette.sunken, borderColor: palette.border },
                      ]}
                    >
                      <Txt
                        adjustsFontSizeToFit
                        color={selected ? palette.onAccent : palette.text}
                        minimumFontScale={0.82}
                        numberOfLines={1}
                        variant="caption"
                        weight={700}
                      >
                        {`${pct}%`}
                      </Txt>
                    </Pressable>
                  )
                })}
                <Txt tone="primary" variant="title3" weight={700}>
                  A
                </Txt>
              </View>

              <Txt tone="secondary" variant="subhead">
                {myCopy.text.weight}
              </Txt>
              <View accessibilityRole="radiogroup" style={styles.weightRow}>
                {TEXT_WEIGHTS.map((w) => {
                  const selected = choice.textWeight === w
                  return (
                    <Pressable
                      accessibilityLabel={myCopy.text.weights[w]}
                      accessibilityRole="radio"
                      aria-checked={selected}
                      key={w}
                      onPress={() => {
                        tapHaptic()
                        setTextWeight(w)
                      }}
                      style={[
                        styles.weightCard,
                        {
                          backgroundColor: selected ? palette.accentTint : palette.sunken,
                          borderColor: selected ? palette.accent : palette.border,
                        },
                      ]}
                    >
                      <Txt
                        color={selected ? palette.accentText : palette.text}
                        style={{ fontFamily: fontFamily(w) }}
                        variant="title3"
                        weight={w}
                      >
                        Aa
                      </Txt>
                      <Txt
                        adjustsFontSizeToFit
                        color={selected ? palette.accentText : palette.text2}
                        numberOfLines={1}
                        variant="caption"
                        weight={selected ? 700 : 500}
                      >
                        {myCopy.text.weights[w]}
                      </Txt>
                    </Pressable>
                  )
                })}
              </View>

              <Txt tone="tertiary" variant="footnote">
                {myCopy.text.note}
              </Txt>
            </View>
          ) : null}

          {tool === 'icons' ? (
            <View accessibilityRole="radiogroup" style={styles.iconStyleRow}>
              {ICON_STYLES.map((styleName: IconStyle) => {
                const selected = choice.iconStyle === styleName
                return (
                  <Pressable
                    accessibilityLabel={myCopy.icons[styleName]}
                    accessibilityRole="radio"
                    aria-checked={selected}
                    key={styleName}
                    onPress={() => {
                      tapHaptic()
                      setIconStyle(styleName)
                    }}
                    style={[
                      styles.iconStyleCard,
                      {
                        backgroundColor: selected ? palette.accentTint : palette.sunken,
                        borderColor: selected ? palette.accent : palette.border,
                      },
                    ]}
                  >
                    <View style={styles.iconSamplePair}>
                      <Icon
                        color={selected ? palette.accentText : palette.text}
                        name="chats-circle"
                        size={22}
                        styleMode={styleName}
                      />
                      <Icon
                        color={selected ? palette.accentText : palette.text}
                        name="wallet"
                        size={22}
                        styleMode={styleName}
                      />
                    </View>
                    <Txt
                      adjustsFontSizeToFit
                      color={selected ? palette.accentText : palette.text}
                      numberOfLines={1}
                      variant="caption"
                      weight={selected ? 700 : 500}
                    >
                      {myCopy.icons[styleName]}
                    </Txt>
                  </Pressable>
                )
              })}
            </View>
          ) : null}
        </Card>

        {/* 2. LAYOUT */}
        <SectionTitle>{myCopy.layoutSection}</SectionTitle>
        <View style={[styles.grid2, largeText ? styles.stackCol : null]}>
          {BAR_PLACEMENTS.map((place) => {
            const selected = layoutChoice.preset === place
            return (
              <Pressable
                accessibilityHint={myCopy.layouts[place].hint}
                accessibilityLabel={myCopy.layouts[place].title}
                accessibilityRole="radio"
                aria-checked={selected}
                key={place}
                onPress={() => {
                  tapHaptic()
                  setLayoutPreset(place)
                }}
                style={[
                  styles.layoutCard,
                  largeText ? styles.layoutCardStacked : null,
                  {
                    backgroundColor: selected ? palette.accentTint : palette.surface,
                    borderColor: selected ? palette.accent : palette.border,
                  },
                ]}
              >
                <LayoutSchematic active={selected} placement={place} />
                <View style={styles.layoutText}>
                  <View style={styles.titleWithCheck}>
                    <Txt
                      color={selected ? palette.accentText : palette.text}
                      numberOfLines={1}
                      style={styles.flex}
                      variant="bodyStrong"
                    >
                      {myCopy.layouts[place].title}
                    </Txt>
                    {selected ? <Icon color={palette.accentText} filled name="check-circle" size={18} /> : null}
                  </View>
                  <Txt color={selected ? palette.accentText : palette.text2} variant="caption">
                    {myCopy.layouts[place].hint}
                  </Txt>
                </View>
              </Pressable>
            )
          })}
        </View>

        {/* Bar: Always · Hides. The pictures show the bar where it is now. */}
        <Txt style={styles.subTitle} tone="secondary" variant="subhead">
          {myCopy.barMode.title}
        </Txt>
        <View style={[styles.grid2, largeText ? styles.stackCol : null]}>
          {BAR_MODES.map((mode) => {
            const selected = (layoutChoice.barMode ?? 'always') === mode
            return (
              <Pressable
                accessibilityHint={myCopy.barMode[mode].hint}
                accessibilityLabel={`${myCopy.barMode.title}: ${myCopy.barMode[mode].title}`}
                accessibilityRole="radio"
                aria-checked={selected}
                key={mode}
                onPress={() => {
                  tapHaptic()
                  setBarMode(mode)
                }}
                style={[
                  styles.layoutCard,
                  largeText ? styles.layoutCardStacked : null,
                  {
                    backgroundColor: selected ? palette.accentTint : palette.surface,
                    borderColor: selected ? palette.accent : palette.border,
                  },
                ]}
              >
                <BarModeSchematic
                  active={selected}
                  mode={mode}
                  placement={layoutChoice.preset === 'custom' ? layoutChoice.placement : layoutChoice.preset}
                />
                <View style={styles.layoutText}>
                  <View style={styles.titleWithCheck}>
                    <Txt
                      color={selected ? palette.accentText : palette.text}
                      numberOfLines={1}
                      style={styles.flex}
                      variant="bodyStrong"
                    >
                      {myCopy.barMode[mode].title}
                    </Txt>
                    {selected ? <Icon color={palette.accentText} filled name="check-circle" size={18} /> : null}
                  </View>
                  <Txt color={selected ? palette.accentText : palette.text2} variant="caption">
                    {myCopy.barMode[mode].hint}
                  </Txt>
                </View>
              </Pressable>
            )
          })}
        </View>

        <Card
          accessibilityLabel={`${myCopy.layouts.custom.title}. ${myCopy.custom.edit}`}
          onPress={() => {
            tapHaptic()
            setLayoutPreset('custom')
            setCustomOpen(true)
          }}
          style={[
            styles.customEntry,
            layoutChoice.preset === 'custom'
              ? { backgroundColor: palette.accentTint, borderColor: palette.accent }
              : null,
          ]}
        >
          <View
            style={[
              styles.featureIcon,
              { backgroundColor: layoutChoice.preset === 'custom' ? palette.surface : palette.accentTint },
            ]}
          >
            <Icon color={palette.accentText} name="faders" size={20} />
          </View>
          <View style={styles.flex}>
            <Txt color={layoutChoice.preset === 'custom' ? palette.accentText : palette.text} variant="bodyStrong">
              {myCopy.layouts.custom.title}
            </Txt>
            <Txt color={layoutChoice.preset === 'custom' ? palette.accentText : palette.text2} variant="subhead">
              {myCopy.layouts.custom.hint}
            </Txt>
          </View>
          <Icon
            color={layoutChoice.preset === 'custom' ? palette.accentText : palette.text3}
            name="caret-right"
            size={18}
          />
        </Card>

        <Card padded={false}>
          <Row
            chevron
            leading={
              <View style={[styles.featureIcon, { backgroundColor: palette.accentTint }]}>
                <Icon color={palette.accentText} name="arrows-down-up" size={20} />
              </View>
            }
            onPress={() => {
              tapHaptic()
              const target = chatsInMenuWithCounter(features) ? '/(wallet)' : '/chats'
              router.back()
              requestAnimationFrame(() => {
                enterRearrangeMode()
                router.navigate(target)
              })
            }}
            subtitle={myCopy.rearrange.openHint}
            subtitleLines={0}
            title={myCopy.rearrange.openOnScreen}
            titleLines={2}
          />
          <Row
            chevron
            leading={
              <View style={[styles.featureIcon, { backgroundColor: palette.sunken }]}>
                <Icon color={palette.text2} name="eye-slash" size={20} />
              </View>
            }
            onPress={() => {
              tapHaptic()
              setHiddenOpen(true)
            }}
            subtitle={
              hiddenEntries.length > 0
                ? myCopy.rearrange.hiddenCount(hiddenEntries.length)
                : myCopy.rearrange.hiddenEmpty
            }
            subtitleLines={0}
            title={myCopy.rearrange.hiddenTitle}
            titleLines={2}
          />
        </Card>

        {/* 3. FEATURES */}
        <SectionTitle>{myCopy.featuresSection}</SectionTitle>
        <View style={[styles.grid2, largeText ? styles.stackCol : null]}>
          {MODE_NAMES.map((name) => {
            const selected = activeMode === name
            return (
              <Pressable
                accessibilityHint={settingsCopy.modes[name].hint}
                accessibilityLabel={settingsCopy.modes[name].title}
                accessibilityRole="button"
                aria-selected={selected}
                key={name}
                onPress={() => {
                  tapHaptic()
                  applyMode(name)
                }}
                style={[
                  styles.modeTile,
                  largeText ? styles.layoutCardStacked : null,
                  {
                    backgroundColor: selected ? palette.accentTint : palette.surface,
                    borderColor: selected ? palette.accent : palette.border,
                  },
                ]}
              >
                <View style={styles.titleWithCheck}>
                  <Icon
                    color={selected ? palette.accentText : palette.text2}
                    filled={selected}
                    name={MODE_ICONS[name]}
                    size={22}
                  />
                  {selected ? <Icon color={palette.accentText} filled name="check-circle" size={18} /> : null}
                </View>
                <Txt
                  color={selected ? palette.accentText : palette.text}
                  numberOfLines={2}
                  variant="callout"
                  weight={700}
                >
                  {settingsCopy.modes[name].title}
                </Txt>
                <Txt color={selected ? palette.accentText : palette.text2} variant="caption">
                  {settingsCopy.modes[name].hint}
                </Txt>
              </Pressable>
            )
          })}
        </View>

        {/* 3 Lunko Positions */}
        <Card style={styles.sectionCard}>
          <Txt variant="bodyStrong">{myCopy.lunkoTitle}</Txt>
          <View accessibilityRole="radiogroup" style={[styles.lunkoRow, largeText ? styles.stackCol : null]}>
            {LUNKO_POSITIONS.map((pos) => {
              const selected = lunkoPosition === pos
              return (
                <Pressable
                  accessibilityHint={myCopy.lunkoPositions[pos].hint}
                  accessibilityLabel={myCopy.lunkoPositions[pos].title}
                  accessibilityRole="radio"
                  aria-checked={selected}
                  key={pos}
                  onPress={() => {
                    tapHaptic()
                    setLunkoPosition(pos)
                  }}
                  style={[
                    styles.lunkoCard,
                    largeText ? styles.lunkoCardStacked : null,
                    {
                      backgroundColor: selected ? palette.accentTint : palette.sunken,
                      borderColor: selected ? palette.accent : palette.border,
                    },
                  ]}
                >
                  <View style={styles.lunkoArt}>
                    {pos === 'around' ? (
                      <Image
                        accessibilityIgnoresInvertColors
                        accessible={false}
                        // The still is 1024 px and drawn at 48: Android decodes it at the size it is drawn.
                        resizeMethod="resize"
                        resizeMode="contain"
                        source={LUNKO_CALM_STILL}
                        style={styles.lunkoStill}
                      />
                    ) : pos === 'quiet' ? (
                      <LunkoMark size={28} />
                    ) : (
                      <Icon color={selected ? palette.accentText : palette.text2} name="scan" size={26} />
                    )}
                  </View>
                  <View style={largeText ? styles.flex : styles.lunkoCardWords}>
                    <Txt
                      adjustsFontSizeToFit
                      align={largeText ? 'left' : 'center'}
                      color={selected ? palette.accentText : palette.text}
                      numberOfLines={1}
                      variant="subhead"
                      weight={700}
                    >
                      {myCopy.lunkoPositions[pos].title}
                    </Txt>
                    <Txt
                      align={largeText ? 'left' : 'center'}
                      color={selected ? palette.accentText : palette.text2}
                      variant="caption"
                    >
                      {myCopy.lunkoPositions[pos].hint}
                    </Txt>
                  </View>
                </Pressable>
              )
            })}
          </View>
        </Card>

        {/* All features switches */}
        <Card>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: allFeaturesOpen }}
            onPress={() => {
              tapHaptic()
              setAllFeaturesOpen((v) => !v)
            }}
            style={styles.expandHeader}
          >
            <View style={[styles.featureIcon, { backgroundColor: palette.sunken }]}>
              <Icon color={palette.text2} name="list-checks" size={20} />
            </View>
            <Txt style={styles.flex} variant="bodyStrong">
              {myCopy.allFeatures}
            </Txt>
            <Icon color={palette.text3} name={allFeaturesOpen ? 'caret-up' : 'caret-down'} size={18} />
          </Pressable>

          {allFeaturesOpen ? (
            <View style={styles.switchesBody}>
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
                    subtitle={blocked ? settingsCopy.needsMoney : settingsCopy.features[key].hint}
                    subtitleLines={0}
                    title={settingsCopy.features[key].title}
                    titleLines={2}
                    trailing={
                      <Toggle
                        accessibilityLabel={settingsCopy.features[key].title}
                        disabled={blocked}
                        onChange={(value) => handleFeatureToggle(key, value)}
                        value={on}
                      />
                    }
                  />
                )
              })}
              <StartTabControl />
            </View>
          ) : null}
        </Card>

        {/* Reset Look & Layout (leaves feature switches untouched) */}
        <Button icon="arrow-clockwise" kind="ghost" onPress={() => setAskReset(true)}>
          {myCopy.resetAll}
        </Button>
      </ScrollView>

      {/* Custom Layout Editor Sheet */}
      <Sheet onClose={() => setCustomOpen(false)} open={customOpen} title={myCopy.custom.title}>
        <CustomLayoutSheet onClose={() => setCustomOpen(false)} resolvedItems={resolvedBar.items} />
      </Sheet>

      {/* Hidden Items Sheet */}
      <HiddenItemsSheet onClose={() => setHiddenOpen(false)} open={hiddenOpen} />

      {/* Money Off Confirmation Sheet */}
      <Sheet onClose={() => setAskMoneyOff(false)} open={askMoneyOff} title={settingsCopy.moneyOffTitle}>
        <MoneyOffBody
          onConfirm={() => {
            setAskMoneyOff(false)
            setFeature('money', false)
          }}
          onKeep={() => setAskMoneyOff(false)}
        />
      </Sheet>

      {/* Reset Look & Layout Confirmation Sheet */}
      <Sheet onClose={() => setAskReset(false)} open={askReset} title={myCopy.resetConfirmTitle}>
        <View style={styles.sheetBody}>
          <Txt tone="secondary" variant="body">
            {myCopy.resetConfirmBody}
          </Txt>
          <Button
            icon="arrow-clockwise"
            onPress={() => {
              setAskReset(false)
              forgetLocalWallpaper()
              resetLook()
              resetLayout()
            }}
          >
            {myCopy.resetConfirmAction}
          </Button>
          <Button kind="ghost" onPress={() => setAskReset(false)}>
            {myCopy.cancel}
          </Button>
        </View>
      </Sheet>
    </View>
  )
}

function LayoutSchematic({ active, placement }: { active: boolean; placement: BarPlacement }) {
  const palette = useLook().palette
  const barColor = active ? palette.accent : palette.text3
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.schematic,
        {
          backgroundColor: palette.canvas,
          borderColor: active ? alpha(palette.accentFill, 0.45) : palette.border,
        },
      ]}
    >
      {placement === 'side' ? (
        <View style={styles.schematicRow}>
          <View style={[styles.schematicSide, { backgroundColor: palette.surface, borderRightColor: palette.border }]}>
            <View style={[styles.schematicDot, { backgroundColor: barColor }]} />
            <View style={[styles.schematicDot, { backgroundColor: palette.borderStrong }]} />
            <View style={[styles.schematicDot, { backgroundColor: palette.borderStrong }]} />
          </View>
          <View style={styles.schematicLines}>
            <View style={[styles.schematicLineShort, { backgroundColor: palette.bubbleIn }]} />
            <View style={[styles.schematicLineOut, { backgroundColor: palette.bubbleOut }]} />
          </View>
        </View>
      ) : (
        <View style={styles.schematicCol}>
          {placement === 'top' ? (
            <View
              style={[styles.schematicTop, { backgroundColor: palette.surface, borderBottomColor: palette.border }]}
            >
              <View style={[styles.schematicPill, { backgroundColor: barColor }]} />
              <View style={[styles.schematicDot, { backgroundColor: palette.borderStrong }]} />
            </View>
          ) : null}
          <View style={styles.schematicLines}>
            <View style={[styles.schematicLineShort, { backgroundColor: palette.bubbleIn }]} />
            <View style={[styles.schematicLineOut, { backgroundColor: palette.bubbleOut }]} />
          </View>
          {placement === 'bottom' ? (
            <View
              style={[styles.schematicBottom, { backgroundColor: palette.surface, borderTopColor: palette.border }]}
            >
              <View style={[styles.schematicPill, { backgroundColor: barColor }]} />
              <View style={[styles.schematicDot, { backgroundColor: palette.borderStrong }]} />
              <View style={[styles.schematicDot, { backgroundColor: palette.borderStrong }]} />
            </View>
          ) : null}
          {placement === 'island' ? (
            <View style={[styles.schematicIsland, { backgroundColor: palette.surface, borderColor: barColor }]}>
              <View style={[styles.schematicDot, { backgroundColor: barColor }]} />
              <View style={[styles.schematicDot, { backgroundColor: palette.borderStrong }]} />
              <View style={[styles.schematicDot, { backgroundColor: palette.borderStrong }]} />
            </View>
          ) : null}
        </View>
      )}
    </View>
  )
}

/**
 * «Always» draws the bar in its place; «Hides» draws the same screen with the bar folded into its handle: a small
 * pill with an arrow on the bar's edge.
 */
function BarModeSchematic({ active, mode, placement }: { active: boolean; mode: BarMode; placement: BarPlacement }) {
  const palette = useLook().palette
  if (mode === 'always') return <LayoutSchematic active={active} placement={placement} />
  const handleColor = active ? palette.accent : palette.text3
  const side = placement === 'side'
  const handle = (
    <View
      style={[
        side ? styles.schematicHandleSide : styles.schematicHandleRow,
        { backgroundColor: palette.surface, borderColor: handleColor },
      ]}
    >
      <Icon color={handleColor} name={handleArrow(placement, true)} size={9} />
    </View>
  )
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[
        styles.schematic,
        {
          backgroundColor: palette.canvas,
          borderColor: active ? alpha(palette.accentFill, 0.45) : palette.border,
        },
      ]}
    >
      <View style={side ? styles.schematicRow : styles.schematicCol}>
        {placement === 'top' ? handle : null}
        {side ? handle : null}
        <View style={styles.schematicLines}>
          <View style={[styles.schematicLineShort, { backgroundColor: palette.bubbleIn }]} />
          <View style={[styles.schematicLineOut, { backgroundColor: palette.bubbleOut }]} />
        </View>
        {placement === 'bottom' || placement === 'island' ? handle : null}
      </View>
    </View>
  )
}

function StartTabControl() {
  const settingsCopy = useCopy(SETTINGS_COPY)
  const lensCopy = useCopy(LENS_COPY)
  const features = useFeatures()
  const lunkoPosition = useLunkoPosition()

  const startTabs: { id: StartTab; label: string }[] = [
    { id: 'chats', label: settingsCopy.startTabs.chats },
    ...(features.money ? [{ id: 'money' as const, label: settingsCopy.startTabs.money }] : []),
    ...(features.lens
      ? [{ id: 'lunko' as const, label: lunkoPosition === 'off' ? lensCopy.title : settingsCopy.startTabs.lunko }]
      : []),
  ]
  const selectedStart = startTabs.some((tab) => tab.id === features.startTab) ? features.startTab : 'chats'

  if (startTabs.length < 2) return null

  return (
    <View style={styles.startTabWrap}>
      <Txt tone="secondary" variant="subhead">
        {settingsCopy.startTab}
      </Txt>
      <Segmented items={startTabs} onSelect={setStartTab} selected={selectedStart} />
    </View>
  )
}

/**
 * `resolvedItems` is the bar as it is drawn. It can hold an item the person did not switch on: Chats stay, and on
 * the side Menu is pinned. Such an item shows on and locked, so the switches and the count tell the same story.
 */
function CustomLayoutSheet({ onClose, resolvedItems }: { onClose: () => void; resolvedItems: readonly BarItemId[] }) {
  const palette = useSheetPalette()
  const myCopy = useCopy(MY_LUNKO_COPY)
  const settingsCopy = useCopy(SETTINGS_COPY)
  const lensCopy = useCopy(LENS_COPY)
  const features = useFeatures()
  const lunkoPosition = useLunkoPosition()
  const choice = useLayoutChoice()
  const walletOnly = chatsInMenuWithCounter(features)

  function labelForItem(item: BarItemId): string {
    if (item === 'chats') return settingsCopy.tabs.chats
    if (item === 'money') return settingsCopy.tabs.money
    if (item === 'lunko') return lunkoPosition === 'off' ? lensCopy.title : settingsCopy.tabs.lunko
    if (item === 'menu') return settingsCopy.tabs.menu
    return myCopy.sections[item].title
  }

  const availableItems = ALL_BAR_ITEMS.filter(
    (item) => isBarItemAvailable(item, features) && !(item === 'chats' && walletOnly),
  )
  const orderedSelected = choice.barOrder.filter((item) => availableItems.includes(item))
  const unselected = availableItems.filter((item) => !orderedSelected.includes(item))
  const displayItems = [...orderedSelected, ...unselected]

  return (
    <View style={styles.sheetBody}>
      <Txt tone="secondary" variant="subhead">
        {myCopy.custom.barPlacement}
      </Txt>
      <Segmented
        items={BAR_PLACEMENTS.map((id) => ({ id, label: myCopy.layouts[id].title }))}
        onSelect={(id) => {
          tapHaptic()
          setCustomPlacement(id)
        }}
        selected={choice.placement}
      />

      <View style={styles.customBlock}>
        <Txt variant="bodyStrong">{`${myCopy.custom.barItems} (${resolvedItems.length}/${layoutTokens.maxBarItems})`}</Txt>
        <Txt tone="secondary" variant="footnote">
          {myCopy.custom.barItemsHint}
        </Txt>
        <View style={[styles.customList, { backgroundColor: palette.sunken }]}>
          {displayItems.map((item) => {
            const { chosen, locked, onBar } = customBarSwitch(item, {
              chosen: orderedSelected,
              drawn: resolvedItems,
              walletOnly,
            })
            const idx = orderedSelected.indexOf(item)

            return (
              <View key={item} style={[styles.customItemRow, { borderBottomColor: palette.border }]}>
                <Txt style={styles.flex} variant="subhead" weight={onBar ? 700 : 500}>
                  {labelForItem(item)}
                </Txt>
                {chosen ? (
                  <View style={styles.orderArrows}>
                    <IconButton
                      accessibilityLabel={`${myCopy.custom.moveUp}: ${labelForItem(item)}`}
                      disabled={idx <= 0}
                      icon="arrow-up"
                      onPress={() => moveCustomBarItem(item, -1)}
                    />
                    <IconButton
                      accessibilityLabel={`${myCopy.custom.moveDown}: ${labelForItem(item)}`}
                      disabled={idx < 0 || idx >= orderedSelected.length - 1}
                      icon="arrow-down"
                      onPress={() => moveCustomBarItem(item, 1)}
                    />
                  </View>
                ) : null}
                <Toggle
                  accessibilityLabel={labelForItem(item)}
                  disabled={locked}
                  onChange={() => toggleCustomBarItem(item)}
                  value={onBar}
                />
              </View>
            )
          })}
        </View>
      </View>

      {choice.placement === 'bottom' || choice.placement === 'side' ? (
        <Row
          title={myCopy.custom.showLabels}
          titleLines={2}
          trailing={
            <Toggle
              accessibilityLabel={myCopy.custom.showLabels}
              onChange={setCustomLabels}
              value={choice.showLabels}
            />
          }
        />
      ) : null}

      <Row
        title={myCopy.custom.swipeTabs}
        titleLines={2}
        trailing={
          <Toggle accessibilityLabel={myCopy.custom.swipeTabs} onChange={setCustomSwipe} value={choice.swipeTabs} />
        }
      />

      <StartTabControl />

      <View style={styles.customBlock}>
        <Txt variant="bodyStrong">{myCopy.custom.sectionPlacesTitle}</Txt>
        <Txt tone="secondary" variant="footnote">
          {myCopy.custom.sectionPlacesHint}
        </Txt>
        {SECONDARY_SECTIONS.filter((sec) => isBarItemAvailable(sec, features)).map((sec) => (
          <View key={sec} style={styles.sectionPlaceGroup}>
            <Txt variant="subhead" weight={600}>
              {myCopy.sections[sec].title}
            </Txt>
            <Segmented
              items={SECTION_PLACES.map((place) => ({ id: place, label: myCopy.custom.places[place] }))}
              onSelect={(place) => {
                tapHaptic()
                setSectionPlace(sec, place)
              }}
              selected={choice.sectionPlaces[sec]}
            />
          </View>
        ))}
      </View>

      <Button onPress={onClose}>{myCopy.custom.done}</Button>
    </View>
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

const styles = StyleSheet.create({
  baseBar: {
    paddingBottom: space[2],
    paddingHorizontal: space.screenGutter,
  },
  baseBtn: {
    alignItems: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: space[1] + 2,
    minHeight: 38,
    paddingHorizontal: space[3],
  },
  customBlock: {
    gap: space[2],
  },
  customEntry: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[3],
  },
  customItemRow: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: space[2],
    minHeight: 52,
    paddingHorizontal: space[3],
  },
  customList: {
    borderRadius: radius.sm,
    overflow: 'hidden',
  },
  expandHeader: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[3],
    minHeight: 48,
  },
  featureIcon: {
    alignItems: 'center',
    borderRadius: radius.sm,
    height: 40,
    justifyContent: 'center',
    width: 40,
  },
  flex: { flex: 1 },
  grid2: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[2],
  },
  header: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[2],
    paddingHorizontal: space[2],
    paddingVertical: space[1],
  },
  iconSamplePair: {
    flexDirection: 'row',
    gap: space[2],
  },
  iconStyleCard: {
    alignItems: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    flex: 1,
    gap: space[2],
    justifyContent: 'center',
    minHeight: 78,
    padding: space[2],
  },
  iconStyleRow: {
    flexDirection: 'row',
    gap: space[2],
  },
  layoutCard: {
    borderRadius: radius.card,
    borderWidth: 1,
    flexBasis: '47%',
    flexGrow: 1,
    gap: space[2],
    padding: space[3],
  },
  layoutCardStacked: {
    flexBasis: 'auto',
    width: '100%',
  },
  layoutText: {
    gap: 2,
  },
  lunkoArt: {
    alignItems: 'center',
    height: 48,
    justifyContent: 'center',
    width: 48,
  },
  lunkoCard: {
    alignItems: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    flex: 1,
    gap: space[1],
    padding: space[2],
  },
  lunkoCardStacked: {
    flex: 0,
    flexDirection: 'row',
    gap: space[3],
    paddingHorizontal: space[3],
  },
  lunkoCardWords: {
    alignItems: 'center',
    gap: 2,
  },
  lunkoRow: {
    flexDirection: 'row',
    gap: space[2],
  },
  lunkoStill: {
    height: 48,
    width: 48,
  },
  modeTile: {
    borderRadius: radius.card,
    borderWidth: 1,
    flexBasis: '47%',
    flexGrow: 1,
    gap: space[1],
    minHeight: 102,
    padding: space[3],
  },
  orderArrows: {
    flexDirection: 'row',
  },
  photoBtnRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[2],
  },
  photoControls: {
    borderRadius: radius.sm,
    gap: space[3],
    padding: space[3],
  },
  photoPlaceholder: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  pinnedSample: {
    paddingBottom: space[2],
    paddingHorizontal: space.screenGutter,
  },
  schematic: {
    borderRadius: radius.sm,
    borderWidth: 1,
    height: 54,
    overflow: 'hidden',
  },
  schematicBottom: {
    alignItems: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    height: 12,
    justifyContent: 'space-around',
    paddingHorizontal: 6,
  },
  schematicCol: {
    flex: 1,
    justifyContent: 'space-between',
  },
  schematicDot: {
    borderRadius: 2.5,
    height: 5,
    width: 5,
  },
  schematicHandleRow: {
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    height: 9,
    justifyContent: 'center',
    marginVertical: 2,
    width: 22,
  },
  schematicHandleSide: {
    alignItems: 'center',
    alignSelf: 'center',
    borderBottomRightRadius: radius.pill,
    borderLeftWidth: 0,
    borderTopRightRadius: radius.pill,
    borderWidth: 1,
    height: 22,
    justifyContent: 'center',
    width: 9,
  },
  schematicIsland: {
    alignItems: 'center',
    alignSelf: 'center',
    borderRadius: radius.pill,
    borderWidth: 1,
    flexDirection: 'row',
    gap: 5,
    height: 11,
    marginBottom: 3,
    paddingHorizontal: 7,
  },
  schematicLineOut: {
    alignSelf: 'flex-end',
    borderRadius: 4,
    height: 7,
    width: '48%',
  },
  schematicLines: {
    flex: 1,
    gap: 4,
    justifyContent: 'center',
    paddingHorizontal: 8,
  },
  schematicLineShort: {
    alignSelf: 'flex-start',
    borderRadius: 4,
    height: 7,
    width: '54%',
  },
  schematicPill: {
    borderRadius: 3,
    height: 5,
    width: 14,
  },
  schematicRow: {
    flex: 1,
    flexDirection: 'row',
  },
  schematicSide: {
    alignItems: 'center',
    borderRightWidth: StyleSheet.hairlineWidth,
    gap: 4,
    justifyContent: 'center',
    width: 15,
  },
  schematicTop: {
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    flexDirection: 'row',
    gap: 6,
    height: 12,
    paddingHorizontal: 6,
  },
  screen: { flex: 1 },
  scrollContent: {
    gap: space[3],
    paddingHorizontal: space.screenGutter,
    paddingTop: space[1],
  },
  sectionCard: {
    gap: space[3],
  },
  sectionPlaceGroup: {
    gap: space[1],
  },
  selectedCorner: {
    alignItems: 'center',
    borderRadius: 9,
    height: 18,
    justifyContent: 'center',
    position: 'absolute',
    right: 4,
    top: 4,
    width: 18,
  },
  sheetBody: {
    gap: space[3],
  },
  sheetNote: {
    borderRadius: radius.sm,
    flexDirection: 'row',
    gap: space[3],
    padding: space[4],
  },
  sizeRow: {
    alignItems: 'center',
    flexDirection: 'row',
    gap: space[1] + 2,
  },
  sizeStepBtn: {
    alignItems: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    flex: 1,
    justifyContent: 'center',
    minHeight: 48,
  },
  stackCol: {
    flexDirection: 'column',
  },
  startTabWrap: {
    gap: space[2],
    marginTop: space[2],
  },
  stepDotsRow: {
    flexDirection: 'row',
    gap: space[1] + 2,
  },
  stepPill: {
    alignItems: 'center',
    borderRadius: radius.sm,
    flex: 1,
    justifyContent: 'center',
    minHeight: 40,
  },
  stepperGroup: {
    gap: space[1],
  },
  subTitle: {
    marginTop: space[1],
  },
  swatchCircle: {
    alignItems: 'center',
    borderRadius: 16,
    height: 32,
    justifyContent: 'center',
    width: 32,
  },
  switchesBody: {
    gap: space[1],
    marginTop: space[2],
  },
  themeGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[2],
  },
  themeTile: {
    alignItems: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    flexBasis: '22%',
    flexGrow: 1,
    gap: space[1],
    justifyContent: 'center',
    minHeight: 72,
    paddingHorizontal: 4,
    paddingVertical: space[2],
  },
  thumbBubble: {
    borderRadius: 5,
    bottom: 6,
    height: 11,
    position: 'absolute',
    right: 6,
    width: '55%',
  },
  // A one-line label under an icon takes the tile's whole width: measured to its own width, Android
  // dropped the last letter of a bold label ("Yellow" read "Yello").
  tileLabel: {
    alignSelf: 'stretch',
  },
  titleWithCheck: {
    alignItems: 'center',
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  toolPanel: {
    gap: space[3],
  },
  toolTab: {
    alignItems: 'center',
    borderRadius: radius.sm - 2,
    flex: 1,
    gap: 3,
    justifyContent: 'center',
    minHeight: 48,
    paddingHorizontal: 4,
    paddingVertical: 4,
  },
  toolTabs: {
    borderRadius: radius.sm + 2,
    flexDirection: 'row',
    gap: 4,
    padding: 4,
  },
  wallpaperCard: {
    alignItems: 'center',
    borderRadius: radius.sm,
    borderWidth: 1.5,
    flexBasis: '30%',
    flexGrow: 1,
    gap: 4,
    padding: 6,
  },
  wallpaperGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[2],
  },
  wallpaperThumb: {
    alignSelf: 'stretch',
    borderRadius: 8,
    height: 56,
    overflow: 'hidden',
  },
  weightCard: {
    alignItems: 'center',
    borderRadius: radius.sm,
    borderWidth: 1,
    flex: 1,
    gap: 2,
    justifyContent: 'center',
    minHeight: 68,
    padding: space[2],
  },
  weightRow: {
    flexDirection: 'row',
    gap: space[2],
  },
})
