import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { forgetLocalWallpaper, pickLocalWallpaperPhoto } from './local-wallpaper'

const PICKED = 'file:///cache/ImagePicker/beach.jpg'
const RESIZED = 'file:///cache/ImageManipulator/beach-1280.jpg'

/** The phone in the test: what the picker gives, what the re-encoder does, what was copied and deleted. */
const mockPhone = {
  canceled: false,
  copied: [] as string[],
  copyFails: false,
  deleted: [] as string[],
  folders: new Set<string>(),
  resizes: true,
}

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: async () =>
    mockPhone.canceled
      ? { assets: null, canceled: true }
      : { assets: [{ uri: 'file:///cache/ImagePicker/beach.jpg', width: 4000 }], canceled: false },
}))

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: {
    manipulate: () => {
      if (!mockPhone.resizes) throw new Error('cannot decode')
      return {
        release: () => undefined,
        renderAsync: async () => ({
          release: () => undefined,
          saveAsync: async () => ({ uri: 'file:///cache/ImageManipulator/beach-1280.jpg' }),
        }),
        resize: () => undefined,
      }
    },
  },
  SaveFormat: { JPEG: 'jpeg' },
}))

jest.mock('expo-file-system', () => {
  const address = (parts: unknown[]) =>
    parts.map((part) => (typeof part === 'string' ? part : (part as { uri: string }).uri)).join('/')
  class Directory {
    readonly uri: string
    constructor(...parts: unknown[]) {
      this.uri = address(parts)
    }
    get exists() {
      return mockPhone.folders.has(this.uri)
    }
    create() {
      mockPhone.folders.add(this.uri)
    }
    delete() {
      mockPhone.folders.delete(this.uri)
      mockPhone.deleted.push(this.uri)
    }
  }
  class File {
    readonly uri: string
    constructor(...parts: unknown[]) {
      this.uri = address(parts)
    }
    get exists() {
      return this.uri.startsWith('file:///cache/') && !mockPhone.deleted.includes(this.uri)
    }
    async copy(target: { uri: string }) {
      if (mockPhone.copyFails) throw new Error('disk full')
      mockPhone.copied.push(`${this.uri} -> ${target.uri}`)
    }
    delete() {
      mockPhone.deleted.push(this.uri)
    }
  }
  return { Directory, File, Paths: { cache: { uri: 'file:///cache/' }, document: 'file:///documents' } }
})

const FOLDER = 'file:///documents/my-lunko-wallpaper'

describe('the chat wallpaper photo', () => {
  beforeEach(() => {
    mockPhone.canceled = false
    mockPhone.copied = []
    mockPhone.copyFails = false
    mockPhone.deleted = []
    mockPhone.folders = new Set()
    mockPhone.resizes = true
  })

  it('keeps the resized copy in its own folder and leaves nothing in the cache', async () => {
    const uri = await pickLocalWallpaperPhoto()
    expect(uri?.startsWith(`${FOLDER}/wallpaper-`)).toBe(true)
    expect(mockPhone.copied).toEqual([`${RESIZED} -> ${uri}`])
    expect(mockPhone.deleted).toEqual([PICKED, RESIZED])
  })

  it('keeps a copy of the picked photo when it cannot be resized, and drops the picker’s copy', async () => {
    mockPhone.resizes = false
    const uri = await pickLocalWallpaperPhoto()
    expect(mockPhone.copied).toEqual([`${PICKED} -> ${uri}`])
    expect(mockPhone.deleted).toEqual([PICKED])
  })

  it('leaves nothing in the cache when the photo could not be stored', async () => {
    mockPhone.copyFails = true
    await expect(pickLocalWallpaperPhoto()).rejects.toThrow('disk full')
    expect(mockPhone.deleted).toEqual([PICKED, RESIZED])
  })

  it('does nothing when the person picked no photo', async () => {
    mockPhone.canceled = true
    await expect(pickLocalWallpaperPhoto()).resolves.toBeNull()
    expect(mockPhone.copied).toEqual([])
    expect(mockPhone.deleted).toEqual([])
  })

  it('deletes the wallpaper folder when the wallpaper is reset or the account deleted', () => {
    mockPhone.folders.add(FOLDER)
    forgetLocalWallpaper()
    expect(mockPhone.folders.has(FOLDER)).toBe(false)
    expect(mockPhone.deleted).toEqual([FOLDER])
  })
})
