import type { Address } from '@solana/kit'
import { createMMKV } from 'react-native-mmkv'

import { APP_STORAGE_ID } from '@/features/cluster/data-access/create-cluster-props'

import type { PqKeyRecord } from '../signer'

// What the phone remembers about its practice vault: the key's public record and where the vault is.
// Nothing secret: the key's seed stays in the native module. The app store is cleared with the account.

// The name of the storage entry, not a key.
const ENTRY = 'practice-vault.v1'

export interface VaultRecord {
  v: 1
  key: PqKeyRecord
  wallet: Address
  pqAccount: Address
  settings?: Address
  vault?: Address
  /** The payout the latest request asks for, in lamports (as a string). */
  requested?: { index: string; lamports: string }
}

const storage = createMMKV({ id: APP_STORAGE_ID })

export function loadVaultRecord(): VaultRecord | null {
  const raw = storage.getString(ENTRY)
  if (!raw) return null
  try {
    const record = JSON.parse(raw) as VaultRecord
    return record.v === 1 ? record : null
  } catch {
    return null
  }
}

export function saveVaultRecord(record: VaultRecord) {
  storage.set(ENTRY, JSON.stringify(record))
}

export function forgetVaultRecord() {
  storage.remove(ENTRY)
}
