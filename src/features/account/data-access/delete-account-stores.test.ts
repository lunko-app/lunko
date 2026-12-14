import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

import { deleteAccount, KEPT_ON_PURPOSE, PHONE_STORES } from './delete-account'

const mockCleared: string[] = []

jest.mock('@/adapters/app-lock/app-lock', () => ({
  appLockNative: () => ({ forgetTranslatorFiles: async () => 0, wipeKeys: async () => 0 }),
}))
jest.mock('@/adapters/wallet/forget-wallet', () => ({ forgetWalletOnDevice: async () => undefined }))
jest.mock('@/adapters/translate/on-device', () => ({ onDeviceTranslation: { isInBuild: () => false } }))
jest.mock('@/adapters/messaging/xmtp', () => ({ forgetMessagingOnDevice: async () => undefined }))
jest.mock('@/features/lock/data-access/lock-store', () => ({ forgetAppLock: () => undefined }))
jest.mock('@/adapters/cache/app-cache', () => ({ clearAppCache: () => undefined }))
jest.mock('react-native-mmkv', () => ({
  createMMKV: ({ id }: { id: string }) => ({
    clearAll: () => {
      mockCleared.push(id)
    },
    getString: () => undefined,
    remove: () => undefined,
    set: () => undefined,
  }),
}))
jest.mock('@/adapters/rings/private-rings', () => ({ privateRings: { forget: async () => undefined } }))
jest.mock('@/adapters/wallpaper/local-wallpaper', () => ({ forgetLocalWallpaper: async () => undefined }))
jest.mock('@/features/account/data-access/account-store', () => ({ forgetAccount: () => undefined }))
jest.mock('@/features/account/data-access/device-key', () => ({ forgetDeviceKey: async () => undefined }))
jest.mock('@/features/account/data-access/edge-account', () => ({ deleteAccountOnEdge: async () => undefined }))
jest.mock('@/features/chats/data-access/chat-directory', () => ({ forgetChatsOnDevice: () => undefined }))
jest.mock('@/features/chats/data-access/cleared-chats', () => ({ forgetClearedChats: () => undefined }))
jest.mock('@/features/messaging/data-access/inbox-binding', () => ({ forgetInboxLink: () => undefined }))
jest.mock('@/features/messaging/data-access/shared-messaging', () => ({
  dropSharedMessaging: () => undefined,
  endMessagingErase: () => undefined,
  eraseSharedMessaging: async () => [],
  openSharedMessaging: async () => undefined,
}))
jest.mock('@/features/practice-vault-gate/gate', () => ({ forgetPracticeVault: async () => undefined }))
jest.mock('@/features/my-lunko/data-access/features-store', () => ({ resetFeatures: () => undefined }))
jest.mock('@/features/my-lunko/data-access/layout-store', () => ({ resetLayout: () => undefined }))
jest.mock('@/features/saved/data-access/saved-store', () => ({ forgetSavedOnDevice: async () => undefined }))
jest.mock('@/features/spaces/data-access/spaces-directory', () => ({ forgetSpacesOnDevice: () => undefined }))
jest.mock('@/features/wallet/util/format-error', () => ({ formatError: (error: unknown) => String(error) }))
jest.mock('@/ui/look', () => ({ resetLook: () => undefined }))

const SRC = join(__dirname, '..', '..', '..')

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : sourceFiles(path)
    if (!/\.(ts|tsx)$/.test(entry.name) || /\.test\.(ts|tsx)$/.test(entry.name)) return []
    return [path]
  })
}

/** `const NAME = 'value'` in a file, exported or not. */
function constantsIn(text: string): Map<string, string> {
  const found = new Map<string, string>()
  for (const match of text.matchAll(/\bconst\s+([A-Za-z_$][\w$]*)\s*(?::\s*string\s*)?=\s*['"]([^'"]+)['"]/g)) {
    found.set(match[1] as string, match[2] as string)
  }
  return found
}

/** Every store id the app opens, resolved from a literal or a string constant, with where it is. */
function storeIdsInSource(): { id: string | null; where: string; expression: string }[] {
  const files = sourceFiles(SRC).map((path) => ({ path, text: readFileSync(path, 'utf8') }))
  const exported = new Map<string, string>()
  for (const file of files) {
    for (const [name, value] of constantsIn(file.text)) {
      if (new RegExp(`export\\s+const\\s+${name}\\b`).test(file.text)) exported.set(name, value)
    }
  }
  const found: { id: string | null; where: string; expression: string }[] = []
  for (const file of files) {
    const local = constantsIn(file.text)
    for (const match of file.text.matchAll(/(?:createMMKV|new\s+MMKV)\(\s*\{\s*id\s*(?::\s*([^,}\s]+))?/g)) {
      const expression = (match[1] ?? 'id').trim()
      const where = relative(SRC, file.path).replace(/\\/g, '/')
      // The deletion itself opens each listed store by its id.
      if (where === 'adapters/storage/phone-store.ts' && expression === 'id') continue
      const literal = /^['"]([^'"]+)['"]$/.exec(expression)?.[1]
      const id = literal ?? local.get(expression) ?? exported.get(expression) ?? null
      found.push({ expression, id, where })
    }
    for (const match of file.text.matchAll(/\bopenPhoneStore\(\s*([^)\s]+)\s*\)/g)) {
      const expression = (match[1] as string).trim()
      const where = relative(SRC, file.path).replace(/\\/g, '/')
      // The store module itself opens each listed store by its id.
      if (where === 'adapters/storage/phone-store.ts' && expression === 'id') continue
      const literal = /^['"]([^'"]+)['"]$/.exec(expression)?.[1]
      const id = literal ?? local.get(expression) ?? exported.get(expression) ?? null
      found.push({ expression, id, where })
    }
  }
  return found
}

describe('account deletion wipes every store on the phone', () => {
  beforeEach(() => {
    mockCleared.length = 0
    jest.spyOn(console, 'warn').mockImplementation(() => undefined)
  })

  it('finds the stores the app opens (the scan itself works)', () => {
    const ids = storeIdsInSource().map((entry) => entry.id)
    expect(ids).toEqual(expect.arrayContaining(['lunko-saved', 'lunko-spaces', 'lunko-money', 'app']))
  })

  it('lists every store id of the app either for deletion or as kept on purpose, with a reason', () => {
    const unresolved = storeIdsInSource().filter((entry) => entry.id === null)
    expect(unresolved).toEqual([])

    const listed = new Set<string>([...PHONE_STORES, ...Object.keys(KEPT_ON_PURPOSE)])
    const missing = storeIdsInSource()
      .filter((entry) => entry.id !== null && !listed.has(entry.id))
      .map((entry) => `${entry.id} (${entry.where})`)
    expect(missing).toEqual([])

    for (const [id, reason] of Object.entries(KEPT_ON_PURPOSE)) {
      expect(reason.trim().length).toBeGreaterThan(10)
      expect(PHONE_STORES as readonly string[]).not.toContain(id)
    }
  })

  it('clears every listed store, the practice money choice included', async () => {
    await expect(
      deleteAccount('olena', { forgetLoaded: () => undefined, forgetWallet: async () => undefined }),
    ).resolves.toEqual({ wiped: true })
    expect([...new Set(mockCleared)].filter((id) => !(id in KEPT_ON_PURPOSE)).sort()).toEqual([...PHONE_STORES].sort())
    expect(mockCleared).toContain('lunko-money')
  })
})
