import { CameraView, useCameraPermissions } from 'expo-camera'
import { useRouter } from 'expo-router'
import { useRef, useState } from 'react'
import { Linking, StyleSheet, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { CHATS_COPY } from '@/features/chats/chats-copy'
import { noteScannedInvite } from '@/features/chats/data-access/chat-directory'
import { readInvite } from '@/features/chats/util/invite'
import { useCopy } from '@/i18n/language'
import { Button, IconButton } from '@/ui/button'
import { Icon } from '@/ui/icon'
import { radius, space, usePalette } from '@/ui/look'
import { Card, Screen } from '@/ui/surface'
import { Txt } from '@/ui/text'
import { TOKENS } from '@/ui/tokens.generated'

/** Over the camera picture: Twilight's light text on its darkest field, in every theme. */
const ON_CAMERA = TOKENS.color.twilight.text.primary
const CAMERA_FIELD = TOKENS.color.twilight.bg.sunken

// The camera for a friend's QR code (SOCIAL «QR при зустрічі»). It reads QR codes in the app's own
// window, on the phone, and opens only our own invite links; anything else is named and left alone.

export function ChatsFeatureScan() {
  const copy = useCopy(CHATS_COPY)
  const router = useRouter()
  const palette = usePalette()
  const insets = useSafeAreaInsets()
  const [permission, requestPermission] = useCameraPermissions()
  const [notInvite, setNotInvite] = useState(false)
  const handled = useRef(false)

  if (!permission) return null

  if (!permission.granted) {
    return (
      <Screen
        header={
          <View style={styles.header}>
            <IconButton accessibilityLabel={copy.back} icon="caret-left" onPress={() => router.back()} />
          </View>
        }
      >
        <Card style={styles.card}>
          <Icon color={palette.accentText} name="camera" size={28} />
          <Txt variant="title3">{copy.scanQr}</Txt>
          <Txt tone="secondary" variant="body">
            {copy.cameraNeeded}
          </Txt>
          {permission.canAskAgain ? (
            <Button onPress={() => void requestPermission()}>{copy.allowCamera}</Button>
          ) : (
            <Button onPress={() => void Linking.openSettings()}>{copy.openSettings}</Button>
          )}
        </Card>
      </Screen>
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
          const invite = readInvite(data)
          if (!invite) {
            setNotInvite(true)
            return
          }
          noteScannedInvite(invite)
          router.replace({
            params: { c: invite.code, h: invite.handle, i: invite.inboxId },
            pathname: '/chats/invite',
          })
        }}
        style={StyleSheet.absoluteFill}
      />
      <View style={[styles.top, { paddingTop: insets.top + space[2] }]}>
        <IconButton accessibilityLabel={copy.closeCamera} color={ON_CAMERA} icon="x" onPress={() => router.back()} />
      </View>
      <View pointerEvents="none" style={styles.frameWrap}>
        <View style={[styles.frame, { borderColor: palette.accent }]} />
      </View>
      <View style={[styles.bottom, { paddingBottom: insets.bottom + space[6] }]}>
        {notInvite ? (
          <Card style={styles.card}>
            <Txt variant="bodyStrong">{copy.notInviteTitle}</Txt>
            <Txt tone="secondary" variant="subhead">
              {copy.notInviteBody}
            </Txt>
            <Button
              icon="scan"
              kind="secondary"
              onPress={() => {
                setNotInvite(false)
                handled.current = false
              }}
              size="small"
            >
              {copy.scanAgain}
            </Button>
          </Card>
        ) : (
          <Txt align="center" color={ON_CAMERA} variant="bodyStrong">
            {copy.scanHint}
          </Txt>
        )}
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  bottom: { bottom: 0, left: 0, paddingHorizontal: space[4], position: 'absolute', right: 0 },
  camera: { backgroundColor: CAMERA_FIELD, flex: 1 },
  card: { gap: space[3] },
  frame: { aspectRatio: 1, borderRadius: radius.sheet, borderWidth: 3, width: '68%' },
  frameWrap: {
    alignItems: 'center',
    bottom: 0,
    justifyContent: 'center',
    left: 0,
    position: 'absolute',
    right: 0,
    top: 0,
  },
  header: { flexDirection: 'row', marginLeft: -space[2], paddingTop: space[1] },
  top: { left: 0, paddingHorizontal: space[2], position: 'absolute', right: 0, top: 0 },
})
