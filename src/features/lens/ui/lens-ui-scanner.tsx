import Ionicons from '@expo/vector-icons/Ionicons'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { Button } from 'heroui-native/button'
import { useRef } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'

/**
 * The QR camera of the Lens: an in-window scanner (MOBILE_ARCHITECTURE «Камера, QR»), never the
 * Play services scanner. It reads QR codes only, on the phone, and hands over the first one it sees.
 */
export function LensUiScanner({ onClose, onScanned }: { onClose: () => void; onScanned: (data: string) => void }) {
  const [permission, requestPermission] = useCameraPermissions()
  const handled = useRef(false)

  if (!permission) return null

  if (!permission.granted) {
    return (
      <View className="gap-3 rounded-2xl border border-neutral-200 p-4 dark:border-neutral-800">
        <Text className="text-base font-semibold text-neutral-900 dark:text-white">Scan a QR code</Text>
        <Text className="text-sm text-neutral-700 dark:text-neutral-300">
          LUNKO needs the camera to read a QR code.
        </Text>
        {permission.canAskAgain ? (
          <Button onPress={() => void requestPermission()}>Allow the camera</Button>
        ) : (
          <Button onPress={() => void Linking.openSettings()}>Open settings</Button>
        )}
        <Button variant="ghost" onPress={onClose}>
          Not now
        </Button>
      </View>
    )
  }

  return (
    <View className="h-80 overflow-hidden rounded-2xl bg-black">
      <CameraView
        barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
        facing="back"
        onBarcodeScanned={({ data }) => {
          // The camera reports the same code many times a second; the first one is enough.
          if (handled.current || !data) return
          handled.current = true
          onScanned(data)
        }}
        style={{ flex: 1 }}
      />
      <View className="absolute inset-x-0 bottom-0 flex-row items-center justify-between bg-black/50 px-4 py-3">
        <Text className="flex-1 text-sm text-white">Point the camera at a QR code</Text>
        <Pressable accessibilityLabel="Close the camera" accessibilityRole="button" hitSlop={12} onPress={onClose}>
          <Ionicons color="#FFFFFF" name="close" size={22} />
        </Pressable>
      </View>
    </View>
  )
}
