// Local-only chat wallpaper photo:
// Picked through the system photo picker (zero storage permission), resized locally on the phone
// and stored inside the app's private document folder. Never uploaded, never sent to a peer, and
// wiped whenever replaced, reset or when the account is deleted. The picker's copy and the resized
// file in the cache folder go once the wallpaper is stored. Native modules are loaded lazily so tests
// and older dev-client binaries run cleanly.

import { dropCacheFiles } from '@/adapters/cache/app-cache'

const WALLPAPER_DIR_NAME = 'my-lunko-wallpaper'
const MAX_WALLPAPER_WIDTH = 1280
const JPEG_QUALITY = 0.86

type FileSystemModule = typeof import('expo-file-system')
type ImageManipulatorModule = typeof import('expo-image-manipulator')
type ImagePickerModule = typeof import('expo-image-picker')

function loadFileSystem(): FileSystemModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-file-system') as FileSystemModule
  } catch {
    return null
  }
}

export function forgetLocalWallpaper(): void {
  try {
    const fs = loadFileSystem()
    if (!fs?.Paths?.document) return
    const dir = new fs.Directory(fs.Paths.document, WALLPAPER_DIR_NAME)
    if (dir.exists) dir.delete()
  } catch {
    // Best-effort cleanup when the directory has already been cleared or runs in a headless test.
  }
}

async function resizeLocallyIfAvailable(uri: string, width: number): Promise<string> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { ImageManipulator, SaveFormat } = require('expo-image-manipulator') as ImageManipulatorModule
    const context = ImageManipulator.manipulate(uri)
    if (width > MAX_WALLPAPER_WIDTH) {
      context.resize({ width: MAX_WALLPAPER_WIDTH })
    }
    const rendered = await context.renderAsync()
    try {
      const saved = await rendered.saveAsync({
        compress: JPEG_QUALITY,
        format: SaveFormat.JPEG,
      })
      return saved.uri
    } finally {
      rendered.release()
      context.release()
    }
  } catch {
    return uri
  }
}

export async function pickLocalWallpaperPhoto(): Promise<string | null> {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ImagePicker = require('expo-image-picker') as ImagePickerModule
  const fs = loadFileSystem()
  if (!fs) return null

  const picked = await ImagePicker.launchImageLibraryAsync({
    allowsEditing: false,
    exif: false,
    mediaTypes: ['images'],
    quality: 0.86,
    selectionLimit: 1,
  })
  if (picked.canceled || picked.assets.length === 0) return null

  const asset = picked.assets[0]
  if (!asset) return null
  let sourceUri: string | null = null
  try {
    sourceUri = await resizeLocallyIfAvailable(asset.uri, asset.width)
    forgetLocalWallpaper()
    const dir = new fs.Directory(fs.Paths.document, WALLPAPER_DIR_NAME)
    dir.create({ idempotent: true })
    const target = new fs.File(dir, `wallpaper-${Date.now()}.jpg`)
    await new fs.File(sourceUri).copy(target)
    return target.uri
  } finally {
    dropCacheFiles(asset.uri, sourceUri)
  }
}
