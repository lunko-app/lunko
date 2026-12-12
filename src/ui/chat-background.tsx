import { Image, type ImageSourcePropType, StyleSheet, useWindowDimensions, View } from 'react-native'
import Svg, { Circle, Defs, Path, Pattern, RadialGradient, Rect, Stop } from 'react-native-svg'

import {
  clampPhotoBlur,
  effectivePhotoDim,
  type Palette,
  useLook,
  type WallpaperName,
  wallpaperTokens,
} from '@/ui/look'
import { TOKENS } from '@/ui/tokens.generated'

// Chat-only backgrounds (MY_LUNKO §29, §35, §36; DECISIONS B-08, C-144):
// Six backgrounds — Veil (living corner light), Glow (depth still tinted by the theme), Waves, Dots,
// Clean, and the person's own photo (blurred + dark scrim >= contrast floor so opaque bubbles and
// header text stay >= 4.5:1). Money, Swap, Verified Requests and Receipts never mount this layer.

const GLOW_STILL = require('../../assets/wallpapers/veil-depth.jpg') as ImageSourcePropType

export function useChatOnPhotoScrim(): boolean {
  const { choice } = useLook()
  return choice.wallpaper === 'photo' && Boolean(choice.photoUri)
}

export function ChatBackground({
  heightOverride,
  paletteOverride,
  photoBlurOverride,
  photoDimOverride,
  photoUriOverride,
  wallpaperOverride,
  widthOverride,
}: {
  wallpaperOverride?: WallpaperName
  paletteOverride?: Palette
  photoUriOverride?: string | null
  photoBlurOverride?: number
  photoDimOverride?: number
  widthOverride?: number
  heightOverride?: number
} = {}) {
  const { choice, palette: activePalette } = useLook()
  const windowSize = useWindowDimensions()
  const palette = paletteOverride ?? activePalette
  const width = Math.max(1, Math.round(widthOverride ?? windowSize.width))
  const height = Math.max(1, Math.round(heightOverride ?? windowSize.height))
  const rawWallpaper = wallpaperOverride ?? choice.wallpaper
  const photoUri = photoUriOverride !== undefined ? photoUriOverride : choice.photoUri
  const wallpaper: WallpaperName = rawWallpaper === 'photo' && !photoUri ? 'veil' : rawWallpaper

  if (wallpaper === 'clean') {
    return <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: palette.canvas }]} />
  }

  if (wallpaper === 'photo' && photoUri) {
    const blur = clampPhotoBlur(photoBlurOverride ?? choice.photoBlur)
    const dim = effectivePhotoDim(photoDimOverride ?? choice.photoDim, palette.base)
    const scrim =
      palette.base === 'twilight' ? wallpaperTokens.photo.scrimTwilight : wallpaperTokens.photo.scrimDaylight
    return (
      <View pointerEvents="none" style={StyleSheet.absoluteFill}>
        <Image blurRadius={blur} resizeMode="cover" source={{ uri: photoUri }} style={StyleSheet.absoluteFill} />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: scrim, opacity: dim }]} />
      </View>
    )
  }

  if (wallpaper === 'glow') {
    const tintAlpha = wallpaperTokens.glowTintAlpha[palette.base]
    return (
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: palette.canvas }]}>
        <Image
          blurRadius={palette.dark ? 2 : 6}
          resizeMode="cover"
          source={GLOW_STILL}
          style={[StyleSheet.absoluteFill, { opacity: palette.dark ? 0.72 : 0.16 }]}
        />
        <Svg height={height} style={StyleSheet.absoluteFill} width={width}>
          <Defs>
            <RadialGradient cx="16%" cy="10%" id="chat-glow-a" rx="85%" ry="75%">
              <Stop offset="0" stopColor={palette.glow} stopOpacity={tintAlpha} />
              <Stop offset="1" stopColor={palette.glow} stopOpacity={0} />
            </RadialGradient>
            <RadialGradient cx="88%" cy="84%" id="chat-glow-b" rx="75%" ry="65%">
              <Stop offset="0" stopColor={palette.accentTint} stopOpacity={palette.dark ? 0.28 : 0.65} />
              <Stop offset="1" stopColor={palette.accentTint} stopOpacity={0} />
            </RadialGradient>
          </Defs>
          <Rect fill="url(#chat-glow-a)" height={height} width={width} x={0} y={0} />
          <Rect fill="url(#chat-glow-b)" height={height} width={width} x={0} y={0} />
        </Svg>
      </View>
    )
  }

  const lightHeight = Math.min(height * 0.58, (TOKENS.veil.light.height / TOKENS.veil.light.width) * width * 1.6)
  const lightStrength = palette.dark ? TOKENS.veil.light.alpha : TOKENS.veil.light.alpha * 0.6
  const patternAlpha = wallpaperTokens.patternAlpha[palette.base]

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: palette.canvas }]}>
      <Svg height={height} style={StyleSheet.absoluteFill} width={width}>
        <Defs>
          <RadialGradient cx="10%" cy="0%" id="chat-veil-light" rx="85%" ry="100%">
            <Stop offset="0" stopColor={palette.accentTint} stopOpacity={lightStrength} />
            <Stop offset="1" stopColor={palette.accentTint} stopOpacity={0} />
          </RadialGradient>
          {wallpaper === 'dots' ? (
            <Pattern height={24} id="chat-dots" patternUnits="userSpaceOnUse" width={24}>
              <Circle cx={6} cy={6} fill={palette.accent} fillOpacity={patternAlpha} r={1.8} />
              <Circle cx={18} cy={18} fill={palette.accent} fillOpacity={patternAlpha * 0.8} r={1.5} />
            </Pattern>
          ) : null}
          {wallpaper === 'waves' ? (
            <Pattern height={44} id="chat-waves" patternUnits="userSpaceOnUse" width={88}>
              <Path
                d="M0 22 Q 22 8, 44 22 T 88 22"
                fill="none"
                stroke={palette.accent}
                strokeOpacity={patternAlpha}
                strokeWidth={1.6}
              />
              <Path
                d="M0 40 Q 22 26, 44 40 T 88 40"
                fill="none"
                stroke={palette.accent}
                strokeOpacity={patternAlpha * 0.72}
                strokeWidth={1.3}
              />
            </Pattern>
          ) : null}
        </Defs>
        <Rect fill="url(#chat-veil-light)" height={lightHeight} width={width} x={0} y={0} />
        {wallpaper === 'dots' ? <Rect fill="url(#chat-dots)" height={height} width={width} x={0} y={0} /> : null}
        {wallpaper === 'waves' ? <Rect fill="url(#chat-waves)" height={height} width={width} x={0} y={0} /> : null}
      </Svg>
    </View>
  )
}
