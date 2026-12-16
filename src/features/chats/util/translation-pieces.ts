// Parts of a message the translator never changes (a translation once turned «1 SOL» into «1 соль»):
// token names and tickers, amounts and numbers, @names and .skr names, links (with or without a scheme),
// e-mail addresses and emoji. No placeholder ever goes through the translator: a model bends a placeholder
// as easily as a ticker. Instead:
// - a text goes whole, as before, and its translation counts only when every protected part comes back
//   exactly as it was, so the reader gets a natural sentence;
// - otherwise each sentence goes the same way;
// - a sentence that still bends a protected part is cut into protected pieces and word pieces: only
//   the word pieces are translated, one by one, and put back between the protected pieces in the same order.

export type Piece = { kind: 'keep' | 'words'; text: string }

/** The translator: one text in, its translation out. */
export type Translate = (text: string) => Promise<{ ms: number; text: string }>

const KEPT = new RegExp(
  [
    // A link with a scheme (lunko://, https://), without the sentence's closing punctuation.
    String.raw`[a-z][a-z0-9+.-]*:\/\/\S*[^\s.,;:!?)\]}»"'。、！？]`,
    // An e-mail address.
    String.raw`(?<![A-Za-z0-9._%+@-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,24}(?![A-Za-z0-9-])`,
    // A link without a scheme: www.…, a host with a path (lunko.app/invite, t.me/name), or a bare host on a
    // common domain (solana.com). Other words joined by a dot, such as Node.js, stay words.
    String.raw`(?<![A-Za-z0-9_.@/-])(?:www\.[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+|(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,24}(?=\/)|(?:[A-Za-z0-9-]+\.)+(?:com|org|net|io|app|dev|ai|xyz|gg|me|ua|info))(?:\/\S*[^\s.,;:!?)\]}»"'。、！？])?(?![A-Za-z0-9-])`,
    // An @name, and a .skr name.
    String.raw`(?<![A-Za-z0-9_.])@[A-Za-z0-9_]+(?:\.skr)?`,
    String.raw`(?<![A-Za-z0-9_.@-])[a-z0-9][a-z0-9-]*\.skr(?![A-Za-z0-9])`,
    // An amount or any other number, with its currency sign or percent.
    String.raw`(?<![A-Za-z0-9_])[$€£¥₴]?[+\-−]?\d+(?:[.,'  ]\d+)*%?`,
    // A token name or ticker, 2 to 6 capitals: SOL, USDC, SKR, and a tokenized stock such as NVDAx.
    String.raw`(?<![A-Za-z0-9_])\$?[A-Z]{2,6}x?(?![A-Za-z0-9_])`,
    // Emoji, with skin tones, joined sequences and flags.
    String.raw`(?:\p{Extended_Pictographic}|\p{Regional_Indicator})(?:[\u{FE0F}\u{20E3}\u{1F3FB}-\u{1F3FF}]|\u{200D}\p{Extended_Pictographic}|\p{Regional_Indicator})*`,
  ].join('|'),
  'gu',
)

/** Where a sentence ends: closing punctuation and a space, Chinese or Japanese closing punctuation, a new line. */
const SENTENCE_END = /[.!?…]+\s+|[。！？]+\s*|\n\s*/gu

/** Languages written without spaces between words: no space is added between pieces for them. */
const SPACELESS = new Set(['ja', 'km', 'lo', 'my', 'th', 'zh'])

/** Cuts a text into protected pieces and word pieces; joined back, they give the text exactly. */
export function splitPieces(text: string): Piece[] {
  const pieces: Piece[] = []
  let at = 0
  for (const match of text.matchAll(KEPT)) {
    if (match.index > at) pieces.push({ kind: 'words', text: text.slice(at, match.index) })
    pieces.push({ kind: 'keep', text: match[0] })
    at = match.index + match[0].length
  }
  if (at < text.length) pieces.push({ kind: 'words', text: text.slice(at) })
  return pieces
}

function hasWords(piece: Piece): boolean {
  return piece.kind === 'words' && /\p{L}/u.test(piece.text)
}

/** The text has something to translate besides tickers, amounts, names, links and emoji. */
export function hasWordsToTranslate(text: string): boolean {
  return splitPieces(text).some(hasWords)
}

function sentences(text: string): string[] {
  const parts: string[] = []
  let at = 0
  for (const match of text.matchAll(SENTENCE_END)) {
    const end = match.index + match[0].length
    parts.push(text.slice(at, end))
    at = end
  }
  if (at < text.length) parts.push(text.slice(at))
  return parts
}

function edges(text: string): { core: string; lead: string; trail: string } {
  const [, lead = '', core = '', trail = ''] = /^(\s*)([\s\S]*?)(\s*)$/u.exec(text) ?? []
  return { core, lead, trail }
}

function keptCount(pieces: Piece[]): Map<string, number> {
  const count = new Map<string, number>()
  for (const piece of pieces) if (piece.kind === 'keep') count.set(piece.text, (count.get(piece.text) ?? 0) + 1)
  return count
}

/** Every protected part of the source is in the translation, exactly as it was. */
function keepsAll(source: Piece[], translation: string): boolean {
  const back = keptCount(splitPieces(translation))
  for (const [text, count] of keptCount(source)) if ((back.get(text) ?? 0) < count) return false
  return true
}

/** A space between two pieces that met without one in a language written without spaces. */
function needsSpace(before: string, after: string): boolean {
  if (!before || !after || /\s$/u.test(before) || /^\s/u.test(after)) return false
  return !/[([{«„“‘'"/$@#-]$/u.test(before) && !/^[.,;:!?)\]}»”’'"%…]/u.test(after)
}

/**
 * Translates a text so that tickers, amounts, names, links and emoji stay exactly as they were. The
 * time of every call to the translator is added up.
 */
export async function translateKeeping(
  text: string,
  target: string,
  translate: Translate,
): Promise<{ ms: number; text: string }> {
  const spaced = !SPACELESS.has(target.split('-')[0] ?? target)
  let ms = 0
  const ask = async (words: string): Promise<string> => {
    const done = await translate(words)
    ms += done.ms
    return done.text.trim()
  }
  const join = (before: string, after: string, glued: boolean): string =>
    before + (glued && spaced && needsSpace(before, after) ? ' ' : '') + after

  /** The text in one go; null when the translation bends a protected part. */
  const whole = async (part: string): Promise<string | null> => {
    const pieces = splitPieces(part)
    if (!pieces.some(hasWords)) return part
    const { core, lead, trail } = edges(part)
    const answer = await ask(core)
    return keepsAll(pieces, answer) ? lead + answer + trail : null
  }

  /** Only the word pieces, one by one, put back between the protected pieces. */
  const byPieces = async (part: string): Promise<string> => {
    let out = ''
    let glued = false
    for (const piece of splitPieces(part)) {
      if (!hasWords(piece)) {
        out = join(out, piece.text, glued)
        glued = false
        continue
      }
      const { core, lead, trail } = edges(piece.text)
      out = join(out, lead + (await ask(core)) + trail, lead === '')
      glued = trail === ''
    }
    return out
  }

  const message = await whole(text)
  if (message !== null) return { ms, text: message }

  const parts = sentences(text)
  let out = ''
  let glued = false
  for (const sentence of parts) {
    const translated = (parts.length > 1 ? await whole(sentence) : null) ?? (await byPieces(sentence))
    out = join(out, translated, glued)
    glued = !/\s$/u.test(sentence)
  }
  return { ms, text: out }
}
