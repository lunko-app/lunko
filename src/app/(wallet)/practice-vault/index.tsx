import { PracticeVaultScreen } from '../../../../modules/practice-vault/ui/practice-vault-screen'

// In a build with LUNKO_PQ=1 only: without the flag Metro never crawls this folder (metro.config.js).
export default function PracticeVault() {
  return <PracticeVaultScreen />
}
