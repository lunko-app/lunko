// The marks of this module: its words in both languages, its native module's name and refusal, its store
// key and the two programs it calls. One list for both checks: the exported bundle (check-bundle.mjs) and
// the app's source tree outside this package (check-source.mjs).
export const MARKS = [
  'Practice vault',
  'Тренувальний сейф',
  'What is protected today',
  'Що захищено сьогодні',
  // Not 'ML-DSA-44' on its own: the WebCrypto layer every build carries names that algorithm in its tables.
  'FIPS 204',
  'Only a Vector message is signed',
  'PqSigner',
  'practice-vault.v1',
  'AGR8e7yDMq6QesW44AuqahyXcjRSA33dUEH21Wn87Ly', // Vector on devnet
  'SMRTzfY6DfH5ik3TKiyLFfXexV8uSG3d2UksSCYdunG', // Squads Smart Account
]

/** Text outside ASCII as a minifier or an escaping editor writes it: \uXXXX, either case. */
const escaped = (s, upper) =>
  s.replace(/[^\x00-\x7f]/g, (c) => {
    const hex = c.charCodeAt(0).toString(16).padStart(4, '0')
    return `\\u${upper ? hex.toUpperCase() : hex}`
  })

/** Whether `text` holds `mark` in any of its spellings. */
export const holds = (text, mark) =>
  [mark, escaped(mark, false), escaped(mark, true)].some((form) => text.includes(form))
