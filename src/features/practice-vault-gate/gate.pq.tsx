// The door in a build with LUNKO_PQ=1: everything behind it, words included, lives in the module's own
// package (modules/practice-vault), which a build without the flag never reads (metro.config.js).
export { forgetPracticeVault, PracticeVaultEntry } from '../../../modules/practice-vault/gate'
