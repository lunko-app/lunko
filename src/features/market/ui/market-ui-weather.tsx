import { Image, type ImageSourcePropType, StyleSheet, View } from 'react-native'

import { useMarketWeather } from '@/features/market/data-access/market-screen'
import { MARKET_SCREEN_COPY } from '@/features/market/market-screen-copy'
import { MarketUiChange, MarketUiSource } from '@/features/market/ui/market-ui-parts'
import { type MarketWeather, WEATHER_ICON, weatherFreshness } from '@/features/market/util/market-weather'
import { useLunkoPosition } from '@/features/my-lunko/data-access/features-store'
import { useCopy } from '@/i18n/language'
import { Icon } from '@/ui/icon'
import { space, usePalette } from '@/ui/look'
import { InfoButton } from '@/ui/sheet'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'

// The market colour on the Money tab: the weather, its figure and icon, "as of" and
// the source — always together. Lunko stands beside it in the weather's colour: one still
// per weather, made from the mascot's reference sheet.

const LUNKO: Record<MarketWeather, ImageSourcePropType> = {
  calm: require('../../../../assets/images/lunko/lunko_still_market_calm_1024_v0.2.png'),
  cloudy: require('../../../../assets/images/lunko/lunko_still_market_cloudy_1024_v0.2.png'),
  rainy: require('../../../../assets/images/lunko/lunko_still_market_rainy_1024_v0.2.png'),
  sunny: require('../../../../assets/images/lunko/lunko_still_market_sunny_1024_v0.2.png'),
}

/** The still is square; Lunko fills about 60 % of its width, so it sits partly past the card's edge. */
const LUNKO_SIZE = 128

export function MarketUiWeather({ onPress }: { onPress?: () => void }) {
  const query = useMarketWeather()
  const copy = useCopy(MARKET_SCREEN_COPY)
  const palette = usePalette()
  const lunkoPosition = useLunkoPosition()
  const answer = query.data
  if (!answer || answer.data === null) return null
  const freshness = weatherFreshness(answer.asOf)
  if (freshness === 'expired') return null
  const { change, weather } = answer.data
  // Numbers older than an hour are shown without the weather's colour or Lunko: quiet, not wrong.
  const quiet = freshness === 'quiet' || answer.stale
  const tone = quiet ? { text: palette.text2, tint: palette.sunken } : palette.market[weather]
  const title = quiet ? copy.weatherQuiet : copy.weather[weather]

  return (
    <Card accessibilityLabel={onPress ? `${title}. ${copy.openMarket}` : title} onPress={onPress} style={styles.card}>
      <View style={styles.text}>
        <View style={styles.label}>
          <View style={[styles.badge, { backgroundColor: tone.tint }]}>
            <Icon color={tone.text} filled name={WEATHER_ICON[weather]} size={18} />
          </View>
          <Txt style={styles.flex} tone="secondary" variant="subhead">
            {copy.weatherInfoTitle}
          </Txt>
          <InfoButton body={copy.weatherInfo} size={18} title={copy.weatherInfoTitle} />
        </View>
        <Txt variant="title3">{title}</Txt>
        <View style={styles.figure}>
          <MarketUiChange value={change} variant="callout" />
          {/* One line: Android dropped the last word of a label that hugs its text ("trong 24 giờ"). */}
          <Txt numberOfLines={1} tone="secondary" variant="callout">
            {copy.in24h}
          </Txt>
        </View>
        {weather === 'rainy' && !quiet ? (
          <Txt tone="secondary" variant="footnote">
            {copy.rainyNote}
          </Txt>
        ) : null}
        <MarketUiSource asOf={answer.asOf} attribution={answer.attribution} stale={answer.stale} />
      </View>
      {quiet || lunkoPosition !== 'around' ? null : (
        <Image
          accessibilityIgnoresInvertColors
          accessible={false}
          // The still is 1024 px and drawn at 128: Android decodes it at the size it is drawn.
          resizeMethod="resize"
          resizeMode="contain"
          source={LUNKO[weather]}
          style={styles.lunko}
        />
      )}
    </Card>
  )
}

const styles = StyleSheet.create({
  badge: { alignItems: 'center', borderRadius: 14, height: 28, justifyContent: 'center', width: 28 },
  card: { alignItems: 'flex-end', flexDirection: 'row', overflow: 'hidden' },
  figure: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  flex: { flex: 1 },
  label: { alignItems: 'center', flexDirection: 'row', gap: space[2] },
  lunko: {
    height: LUNKO_SIZE,
    marginBottom: -space[3],
    marginLeft: -space[3],
    marginRight: -space[6],
    width: LUNKO_SIZE,
  },
  text: { flex: 1, gap: space[2] },
})
