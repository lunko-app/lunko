import { CameraView, useCameraPermissions } from 'expo-camera'
import { useRef } from 'react'
import { Linking, StyleSheet, View } from 'react-native'

import { LENS_COPY } from '@/features/lens/lens-copy'
import { useCopy } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { alpha, radius, space, usePalette } from '@/ui/look'
import { Card } from '@/ui/surface'
import { Txt } from '@/ui/text'
import { TOKENS } from '@/ui/tokens.generated'

/** Over the camera picture: Twilight's light text on its darkest field, in every theme. */
const ON_CAMERA = TOKENS.color.twilight.text.primary
const CAMERA_FIELD = TOKENS.color.twilight.bg.sunken

/**
 * The QR camera of the Lens: an in-window scanner (MOBILE_ARCHITECTURE «Камера, QR»), never the
 * Play services scanner. It reads QR codes only, on the phone, and hands over the first one it sees.
 */
export function LensUiScanner({ onClose, onScanned }: { onClose: () => void; onScanned: (data: string) => void }) {
  const copy = useCopy(LENS_COPY)
  const palette = usePalette()
  const [permission, requestPermission] = useCameraPermissions()
  const handled = useRef(false)

  if (!permission) return null

  if (!permission.granted) {
    return (
      <Card style={styles.card}>
        <Icon color={palette.accentText} name="camera" size={28} />
        <Txt variant="title3">{copy.scanQr}</Txt>
        <Txt tone="secondary" variant="body">
          {copy.camera.needed}
        </Txt>
        {permission.canAskAgain ? (
          <Button onPress={() => void requestPermission()}>{copy.camera.allow}</Button>
        ) : (
          <Button onPress={() => void Linking.openSettings()}>{copy.camera.openSettings}</Button>
        )}
        <Button kind="ghost" onPress={onClose}>
          {copy.camera.notNow}
        </Button>
      </Card>
    )
  }

  return (
    <View style={styles.camera}>
      <CameraView
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        facing="back"
        onBarcodeScanned={({ data }) => {
          // The camera reports the same code many times a second; the first one is enough.
          if (handled.current || !data) return
          handled.current = true
          onScanned(data)
        }}
        style={StyleSheet.absoluteFill}
      />
      <View pointerEvents="none" style={styles.frameWrap}>
        <View style={[styles.frame, { borderColor: palette.accent }]} />
      </View>
      <View style={styles.close}>
        <IconButton accessibilityLabel={copy.camera.close} color={ON_CAMERA} icon="x" onPress={onClose} />
      </View>
      <View pointerEvents="none" style={[styles.hint, { backgroundColor: alpha(CAMERA_FIELD, 0.6) }]}>
        <Txt align="center" color={ON_CAMERA} variant="subhead" weight={600}>
          {copy.camera.hint}
        </Txt>
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  camera: { backgroundColor: CAMERA_FIELD, borderRadius: radius.card, height: 340, overflow: 'hidden' },
  card: { gap: space[3] },
  close: { position: 'absolute', right: space[1], top: space[1] },
  frame: { aspectRatio: 1, borderRadius: radius.sheet, borderWidth: 3, width: '58%' },
  frameWrap: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  hint: { bottom: 0, left: 0, paddingHorizontal: space[4], paddingVertical: space[3], position: 'absolute', right: 0 },
})
