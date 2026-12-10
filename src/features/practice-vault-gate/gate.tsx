// The door to the optional module (modules/practice-vault) in a build without it (LUNKO_PQ unset, the
// default): nothing of the module reaches the bundle. With LUNKO_PQ=1 Metro takes gate.pq.tsx instead
// (metro.config.js); jest and tsc always see this file.

export function PracticeVaultEntry() {
  return null
}

/** Account deletion calls this; a build without the module has no key to forget. */
export function forgetPracticeVault(): Promise<void> {
  return Promise.resolve()
}

// Both doors offer the same names: tsc fails here when this file drifts from gate.pq.tsx.
type VaultDoor = keyof typeof import('@/features/practice-vault-gate/gate.pq')
type PlainDoor = keyof typeof import('@/features/practice-vault-gate/gate')
const doorsInStep: [VaultDoor] extends [PlainDoor] ? ([PlainDoor] extends [VaultDoor] ? true : never) : never = true
void doorsInStep
