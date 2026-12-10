import { beforeEach, describe, expect, it, jest } from '@jest/globals'
import type { Address } from '@solana/kit'

import { loadVaultRecord, saveVaultRecord, type VaultRecord } from './data-access/vault-store'
import { forgetPracticeVault } from './forget'
import * as PqSigner from './signer'

jest.mock('react-native-mmkv', () => {
  const values = new Map<string, string>()
  return {
    createMMKV: () => ({
      getString: (key: string) => values.get(key),
      remove: (key: string) => values.delete(key),
      set: (key: string, value: string) => values.set(key, value),
    }),
  }
})
jest.mock('@/features/cluster/data-access/create-cluster-props', () => ({ APP_STORAGE_ID: 'app' }))
jest.mock('./signer', () => ({ deleteKey: jest.fn(async () => undefined), isAvailable: jest.fn(() => true) }))

const signer = jest.mocked(PqSigner)
const RECORD: VaultRecord = {
  key: { alg: 'ML-DSA-44', created: '2026-12-10T00:00:00Z', publicKey: 'AAAA', v: 1 },
  pqAccount: 'SysvarC1ock11111111111111111111111111111111' as Address,
  v: 1,
  wallet: '11111111111111111111111111111111' as Address,
}

describe('forgetting the vault, as account deletion does', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    signer.isAvailable.mockReturnValue(true)
  })

  it('wipes the record and the key on this phone', async () => {
    saveVaultRecord(RECORD)
    expect(loadVaultRecord()).toEqual(RECORD)
    await forgetPracticeVault()
    expect(loadVaultRecord()).toBeNull()
    expect(signer.deleteKey).toHaveBeenCalledTimes(1)
  })

  it('still forgets the record where the native module is not linked', async () => {
    signer.isAvailable.mockReturnValue(false)
    saveVaultRecord(RECORD)
    await forgetPracticeVault()
    expect(loadVaultRecord()).toBeNull()
    expect(signer.deleteKey).not.toHaveBeenCalled()
  })

  it('fails loudly when the key cannot be deleted, so the deletion step reports it', async () => {
    signer.deleteKey.mockRejectedValueOnce(new Error('keystore busy'))
    saveVaultRecord(RECORD)
    await expect(forgetPracticeVault()).rejects.toThrow('keystore busy')
  })
})
