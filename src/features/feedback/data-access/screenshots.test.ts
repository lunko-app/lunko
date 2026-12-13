import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { FEEDBACK_MAX_IMAGE_BYTES } from '@/features/feedback/util/feedback'

import { pickScreenshots } from './screenshots'

/** The phone in the test: the picked pictures, the re-encoder's files and what was deleted. */
const mockPhone = {
  /** Picture addresses the re-encoder cannot fit within the budget. */
  oversized: new Set<string>(),
  picked: [] as string[],
  saved: [] as string[],
  deleted: [] as string[],
}

jest.mock('expo-image-picker', () => ({
  launchImageLibraryAsync: async () => ({
    assets: mockPhone.picked.map((uri) => ({ height: 2400, uri, width: 1080 })),
    canceled: mockPhone.picked.length === 0,
  }),
}))

jest.mock('expo-image-manipulator', () => ({
  ImageManipulator: {
    manipulate: (uri: string) => ({
      release: () => undefined,
      renderAsync: async () => ({
        release: () => undefined,
        saveAsync: async () => {
          const saved = `file:///cache/ImageManipulator/${mockPhone.saved.length + 1}.jpg`
          mockPhone.saved.push(saved)
          // A base64 text of 3 bytes per 4 characters: over the budget for an oversized picture.
          const bytes = mockPhone.oversized.has(uri) ? 3 * 1024 * 1024 : 3000
          return { base64: 'A'.repeat(Math.ceil(bytes / 3) * 4), height: 1600, uri: saved, width: 720 }
        },
      }),
      resize: () => undefined,
    }),
  },
  SaveFormat: { JPEG: 'jpeg' },
}))

jest.mock('expo-file-system', () => ({
  File: class {
    readonly uri: string
    constructor(uri: string) {
      this.uri = uri
    }
    get exists() {
      return !mockPhone.deleted.includes(this.uri)
    }
    delete() {
      mockPhone.deleted.push(this.uri)
    }
  },
  Paths: { cache: { uri: 'file:///cache/' } },
}))

const FIRST = 'file:///cache/ImagePicker/one.png'
const SECOND = 'file:///cache/ImagePicker/two.png'

describe('feedback screenshots', () => {
  beforeEach(() => {
    mockPhone.deleted = []
    mockPhone.oversized = new Set()
    mockPhone.picked = []
    mockPhone.saved = []
  })

  it('keeps the re-encoded pictures in memory only: no file of them stays in the cache', async () => {
    mockPhone.picked = [FIRST, SECOND]
    const { failed, shots } = await pickScreenshots(3)

    expect(failed).toBe(0)
    expect(shots).toHaveLength(2)
    for (const shot of shots) expect(shot.uri).toBe(`data:image/jpeg;base64,${shot.base64}`)
    expect(new Set(shots.map((shot) => shot.id)).size).toBe(2)
    expect([...mockPhone.deleted].sort()).toEqual([...mockPhone.saved, FIRST, SECOND].sort())
  })

  it('drops every try of a picture that does not fit, and the picker’s copy of it', async () => {
    mockPhone.picked = [FIRST]
    mockPhone.oversized.add(FIRST)
    const { failed, shots } = await pickScreenshots(1)

    expect(FEEDBACK_MAX_IMAGE_BYTES).toBeLessThan(3 * 1024 * 1024)
    expect(failed).toBe(1)
    expect(shots).toEqual([])
    expect(mockPhone.saved.length).toBeGreaterThan(1)
    expect([...mockPhone.deleted].sort()).toEqual([...mockPhone.saved, FIRST].sort())
  })

  it('does nothing when nothing was picked', async () => {
    await expect(pickScreenshots(2)).resolves.toEqual({ failed: 0, shots: [] })
    expect(mockPhone.deleted).toEqual([])
  })
})
