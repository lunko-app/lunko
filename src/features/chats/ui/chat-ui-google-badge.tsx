import { Image } from 'react-native'
import { useUniwind } from 'uniwind'

// Google's "translated by Google" attribution under every translation, inside the bubble, as in
// Google's own mobile chat example. The files are Google's, unchanged, from its attribution archive
// (docs.cloud.google.com/static/translate/images/google-translate-attribution.zip): the colour
// version on the light bubble, the white one on the dark bubble, shown at their own size.
const onLight = require('@/assets/images/google-translate/color-short.png')
const onDark = require('@/assets/images/google-translate/white-short.png')

export function ChatUiGoogleBadge() {
  const { theme } = useUniwind()
  return (
    <Image
      accessibilityLabel="translated by Google"
      accessibilityRole="image"
      className="self-start"
      source={theme === 'dark' ? onDark : onLight}
      style={{ height: 16, width: 122 }}
    />
  )
}
