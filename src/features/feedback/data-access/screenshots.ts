import { dropCacheFiles } from '@/adapters/cache/app-cache'
import { encodeWithin, type Screenshot } from '@/features/feedback/util/feedback'

// Screenshots for feedback. The person picks them in the system photo picker, which
// needs no permission and shows LUNKO only the pictures picked. Each one is drawn again on the phone as
// a smaller JPEG, so the original file, with its date, camera and place, never leaves the phone. No
// file stays behind: the picker's copies and every JPEG the re-encoder wrote leave the cache folder at
// once, and the thumbnail shows the re-encoded bytes kept in memory.

type ImageManipulatorModule = typeof import('expo-image-manipulator')
type ImagePickerModule = typeof import('expo-image-picker')

export interface Picked {
  shots: Screenshot[]
  /** Pictures picked that could not be re-encoded within the budget. */
  failed: number
}

/** Opens the system photo picker for at most `room` pictures. Nothing picked: no shots. */
export async function pickScreenshots(room: number): Promise<Picked> {
  if (room <= 0) return { failed: 0, shots: [] }
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { launchImageLibraryAsync } = require('expo-image-picker') as ImagePickerModule
  const picked = await launchImageLibraryAsync({
    allowsMultipleSelection: room > 1,
    base64: false,
    exif: false,
    mediaTypes: ['images'],
    quality: 1,
    selectionLimit: room,
  })
  if (picked.canceled) return { failed: 0, shots: [] }
  const shots: Screenshot[] = []
  let failed = 0
  try {
    for (const asset of picked.assets.slice(0, room)) {
      const shot = await reencode(asset.uri, asset.width, asset.height).catch(() => null)
      if (shot) shots.push(shot)
      else failed += 1
    }
  } finally {
    dropCacheFiles(...picked.assets.map((asset) => asset.uri))
  }
  return { failed, shots }
}

function reencode(uri: string, width: number, height: number): Promise<Screenshot | null> {
  return encodeWithin(width, height, async (size, quality) => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ImageManipulator, SaveFormat } = require('expo-image-manipulator') as ImageManipulatorModule
    const context = ImageManipulator.manipulate(uri)
    if (size) context.resize(size)
    const image = await context.renderAsync()
    try {
      const saved = await image.saveAsync({ base64: true, compress: quality, format: SaveFormat.JPEG })
      dropCacheFiles(saved.uri)
      const base64 = saved.base64 ?? ''
      return {
        base64,
        height: saved.height,
        id: `shot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        uri: `data:image/jpeg;base64,${base64}`,
        width: saved.width,
      }
    } finally {
      image.release()
      context.release()
    }
  })
}
