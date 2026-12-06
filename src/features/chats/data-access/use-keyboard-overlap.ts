import { type ComponentRef, useCallback, useEffect, useRef, useState } from 'react'
import { Keyboard, type View } from 'react-native'

/**
 * How far the keyboard covers a view, in points. Android 15+ draws apps edge to edge and no longer
 * resizes the window for the keyboard, so the screen pads itself by the covered part; where the
 * window still resizes, nothing is covered and the padding stays zero.
 */
export function useKeyboardOverlap() {
  const ref = useRef<ComponentRef<typeof View>>(null)
  const keyboardTop = useRef<number | null>(null)
  const [overlap, setOverlap] = useState(0)

  const measure = useCallback(() => {
    const top = keyboardTop.current
    if (top === null) return
    ref.current?.measureInWindow((_x, y, _width, height) => setOverlap(Math.max(0, Math.round(y + height - top))))
  }, [])

  useEffect(() => {
    const shown = Keyboard.addListener('keyboardDidShow', (event) => {
      keyboardTop.current = event.endCoordinates.screenY
      measure()
    })
    const hidden = Keyboard.addListener('keyboardDidHide', () => {
      keyboardTop.current = null
      setOverlap(0)
    })
    return () => {
      shown.remove()
      hidden.remove()
    }
  }, [measure])

  return { onLayout: measure, overlap, ref }
}
