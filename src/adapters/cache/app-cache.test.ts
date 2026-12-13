import { beforeEach, describe, expect, it, jest } from '@jest/globals'

import { clearAppCache, dropCacheFiles } from './app-cache'

const CACHE = 'file:///data/user/0/app.lunko/cache/'

/** The phone's files in the test: an address and whether it can be deleted. */
const mockDisk = {
  cacheExists: true,
  cacheUri: CACHE,
  deleted: [] as string[],
  files: new Map<string, { locked?: boolean }>(),
}

jest.mock('expo-file-system', () => {
  class File {
    readonly uri: string
    constructor(uri: string) {
      this.uri = uri
    }
    get exists() {
      return mockDisk.files.has(this.uri)
    }
    delete() {
      if (mockDisk.files.get(this.uri)?.locked) throw new Error('busy')
      mockDisk.files.delete(this.uri)
      mockDisk.deleted.push(this.uri)
    }
  }
  return {
    File,
    Paths: {
      get cache() {
        return {
          exists: mockDisk.cacheExists,
          list: () =>
            [...mockDisk.files.keys()]
              .filter((uri) => uri.startsWith('file:///data/user/0/app.lunko/cache/'))
              .map((uri) => new File(uri)),
          uri: mockDisk.cacheUri,
        }
      },
    },
  }
})

const PICKED = `${CACHE}ImagePicker/5f1c.jpg`
const RESIZED = `${CACHE}ImageManipulator/9b2e.jpg`
const KEPT = 'file:///data/user/0/app.lunko/files/saved/photos/a1.jpg'
const NEIGHBOUR = 'file:///data/user/0/app.lunko/cache-other/x.jpg'

function put(...uris: string[]) {
  for (const uri of uris) mockDisk.files.set(uri, {})
}

describe('the app cache folder', () => {
  beforeEach(() => {
    mockDisk.cacheExists = true
    mockDisk.cacheUri = CACHE
    mockDisk.deleted = []
    mockDisk.files = new Map()
  })

  it('drops the picker’s copy and the re-encoded file, once each', () => {
    put(PICKED, RESIZED)
    dropCacheFiles(PICKED, RESIZED, PICKED, null, undefined)
    expect(mockDisk.deleted).toEqual([PICKED, RESIZED])
    expect(mockDisk.files.size).toBe(0)
  })

  it('never touches a file outside the cache folder, nor the folder itself', () => {
    put(KEPT, NEIGHBOUR)
    dropCacheFiles(KEPT, NEIGHBOUR, CACHE, 'content://media/external/images/1')
    expect(mockDisk.deleted).toEqual([])
    expect([...mockDisk.files.keys()]).toEqual([KEPT, NEIGHBOUR])
  })

  it('reads the cache address with or without its closing slash', () => {
    mockDisk.cacheUri = CACHE.slice(0, -1)
    put(PICKED, NEIGHBOUR)
    dropCacheFiles(PICKED, NEIGHBOUR)
    expect(mockDisk.deleted).toEqual([PICKED])
  })

  it('keeps going when a copy is already gone or cannot be deleted', () => {
    put(RESIZED)
    mockDisk.files.set(PICKED, { locked: true })
    expect(() => dropCacheFiles(`${CACHE}gone.jpg`, PICKED, RESIZED)).not.toThrow()
    expect(mockDisk.deleted).toEqual([RESIZED])
  })

  it('empties the whole folder when the account is deleted, and leaves the rest of the phone', () => {
    put(PICKED, RESIZED, `${CACHE}feedback/shot.jpg`, KEPT)
    clearAppCache()
    expect([...mockDisk.files.keys()]).toEqual([KEPT])
  })

  it('says how many entries stayed, so the deletion reports the step', () => {
    put(RESIZED)
    mockDisk.files.set(PICKED, { locked: true })
    expect(() => clearAppCache()).toThrow('1 cache entries could not be deleted')
    expect(mockDisk.deleted).toEqual([RESIZED])
  })

  it('does nothing where the folder does not exist', () => {
    mockDisk.cacheExists = false
    put(PICKED)
    expect(() => clearAppCache()).not.toThrow()
    expect(mockDisk.deleted).toEqual([])
  })
})
