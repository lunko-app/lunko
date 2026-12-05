/** Letters (Latin and Cyrillic), digits and the apostrophe inside words; everything else separates words. */
const NOT_WORD = /[^0-9a-zÀ-ɏЀ-ӿ']+/g

/** Splits a text into lowercase words, ignoring punctuation and the kind of apostrophe. */
export function toWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’ʼ`]/g, "'")
    .replace(NOT_WORD, ' ')
    .split(' ')
    .map((word) => word.replace(/^'+|'+$/g, ''))
    .filter(Boolean)
}

export interface WordAccuracy {
  /** Words in the reference text. */
  referenceWords: number
  /** Words the recognizer returned. */
  recognizedWords: number
  /** Substituted, missing and extra words. */
  errors: number
  /** Word error rate: errors divided by the reference words. */
  wer: number
  /** Share of correctly recognized words: 1 − WER, never below 0. */
  accuracy: number
}

/** Compares recognized speech with the text that was read aloud, by word edit distance. */
export function wordAccuracy(reference: string, recognized: string): WordAccuracy {
  const expected = toWords(reference)
  const heard = toWords(recognized)
  const row = Array.from({ length: heard.length + 1 }, (_, index) => index)
  for (let i = 1; i <= expected.length; i++) {
    let diagonal = row[0]
    row[0] = i
    for (let j = 1; j <= heard.length; j++) {
      const above = row[j]
      row[j] = Math.min(above + 1, row[j - 1] + 1, diagonal + (expected[i - 1] === heard[j - 1] ? 0 : 1))
      diagonal = above
    }
  }
  const errors = row[heard.length]
  const wer = expected.length === 0 ? (heard.length === 0 ? 0 : 1) : errors / expected.length
  return {
    accuracy: Math.max(0, 1 - wer),
    errors,
    recognizedWords: heard.length,
    referenceWords: expected.length,
    wer,
  }
}
