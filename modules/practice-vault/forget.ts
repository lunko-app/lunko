import { forgetVaultRecord } from './data-access/vault-store'
import * as PqSigner from './signer'

/**
 * Account deletion wipes the vault on this phone too: its record in the app store, then the key (the sealed
 * seed and the Keystore key that wraps it). Without the native module there is no key to forget.
 */
export async function forgetPracticeVault(): Promise<void> {
  forgetVaultRecord()
  if (PqSigner.isAvailable()) await PqSigner.deleteKey()
}
