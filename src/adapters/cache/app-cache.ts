// The app's cache folder on the phone. The system photo picker copies a picked photo into it, and the
// photo re-encoder writes its JPEGs there; such a copy may still carry the photo's date, camera and
// place. So a copy goes as soon as the photo is kept or dropped, and the whole folder is emptied when
// the account is deleted. A file outside the cache folder is never touched from here.

type FileSystemModule = typeof import('expo-file-system')

function loadFileSystem(): FileSystemModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-file-system') as FileSystemModule
  } catch {
    return null
  }
}

/** The cache folder's address with its closing slash, or null where there is no file system. */
function cacheRoot(fs: FileSystemModule | null): string | null {
  const uri = fs?.Paths?.cache?.uri
  if (!uri) return null
  return uri.endsWith('/') ? uri : `${uri}/`
}

/** Deletes the files the picker or the re-encoder left in the cache folder; any other address is left alone. */
export function dropCacheFiles(...uris: readonly (string | null | undefined)[]): void {
  const fs = loadFileSystem()
  const root = cacheRoot(fs)
  if (!fs || !root) return
  for (const uri of new Set(uris)) {
    if (!uri || !uri.startsWith(root) || uri.length <= root.length) continue
    try {
      const file = new fs.File(uri)
      if (file.exists) file.delete()
    } catch {
      // Best effort: whatever stays goes with the cache when the account is deleted.
    }
  }
}

/**
 * Account deletion: everything inside the cache folder goes; the folder itself stays, as the system
 * expects. Throws when something could not be deleted, so the deletion reports a step that failed.
 */
export function clearAppCache(): void {
  const fs = loadFileSystem()
  const cache = fs?.Paths?.cache
  if (!cache?.exists) return
  let left = 0
  for (const entry of cache.list()) {
    try {
      entry.delete()
    } catch {
      left += 1
    }
  }
  if (left > 0) throw new Error(`${left} cache entries could not be deleted`)
}
