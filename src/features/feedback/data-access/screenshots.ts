import { ImageManipulator, SaveFormat } from 'expo-image-manipulator'
import { launchImageLibraryAsync } from 'expo-image-picker'

import { encodeWithin, type Screenshot } from '@/features/feedback/util/feedback'

// Screenshots for feedback (DECISIONS P-24). The person picks them in the system photo picker, which
// needs no permission and shows LUNKO only the pictures picked. Each one is drawn again on the phone as
// a smaller JPEG, so the original file, with its date, camera and place, never leaves the phone.

export interface Picked {
  shots: Screenshot[]
  /** Pictures picked that could not be re-encoded within the budget. */
  failed: number
}

/** Opens the system photo picker for at most `room` pictures. Nothing picked: no shots. */
export async function pickScreenshots(room: number): Promise<Picked> {
  if (room <= 0) return { failed: 0, shots: [] }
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
  for (const asset of picked.assets.slice(0, room)) {
    const shot = await reencode(asset.uri, asset.width, asset.height).catch(() => null)
    if (shot) shots.push(shot)
    else failed += 1
  }
  return { failed, shots }
}

function reencode(uri: string, width: number, height: number): Promise<Screenshot | null> {
  return encodeWithin(width, height, async (size, quality) => {
    const context = ImageManipulator.manipulate(uri)
    if (size) context.resize(size)
    const image = await context.renderAsync()
    try {
      const saved = await image.saveAsync({ base64: true, compress: quality, format: SaveFormat.JPEG })
      return { base64: saved.base64 ?? '', height: saved.height, uri: saved.uri, width: saved.width }
    } finally {
      image.release()
      context.release()
    }
  })
}
