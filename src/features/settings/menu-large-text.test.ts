import { describe, expect, it, jest } from '@jest/globals'
import { readFileSync } from 'fs'
import { join } from 'path'

import { FEATURE_KEYS } from '@/features/my-lunko/util/features'
import { SAFETY_COPY } from '@/features/safety/safety-copy'
import { SETTINGS_COPY } from '@/features/settings/settings-copy'
import { MONEY_COPY } from '@/features/wallet/money-copy'
import { copyIn, UI_LANGUAGES, type UiLanguage } from '@/i18n/language'
import { TOKENS } from '@/ui/tokens.generated'

// The Menu with large text set on the phone (font size 1.3) on a narrow phone (360 dp): nothing
// loses its end to "…". A row title or switch label wraps to a second line, and where two lines are
// not enough the language takes a shorter name; the line under it runs whole; a segment's label
// shrinks a little to fit. No word is wider than its line. Widths come from the advance widths in
// the app's own Onest files, the line breaks from the spaces; the look itself is checked on the device.

jest.mock('@/features/account/data-access/account-store', () => ({ useReaderLanguage: () => 'en' }))

const FONT_SCALE = 1.3
const SCREEN = 360
const { space, type } = TOKENS

/** One font file's advance widths, read from its cmap (format 4) and hmtx tables, in em. */
function advances(file: string): (char: string) => number {
  const bytes = readFileSync(join(__dirname, '..', '..', '..', 'assets', 'fonts', file))
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const tables = new Map<string, number>()
  for (let index = 0; index < view.getUint16(4); index++) {
    const record = 12 + index * 16
    tables.set(String.fromCharCode(...bytes.subarray(record, record + 4)), view.getUint32(record + 8))
  }
  const table = (tag: string) => {
    const offset = tables.get(tag)
    if (offset === undefined) throw new Error(`${file} has no ${tag} table`)
    return offset
  }
  const unitsPerEm = view.getUint16(table('head') + 18)
  const metrics = view.getUint16(table('hhea') + 34)
  const cmap = table('cmap')
  let unicode = -1
  for (let index = 0; index < view.getUint16(cmap + 2); index++) {
    const entry = cmap + 4 + index * 8
    if (view.getUint16(entry) === 3 && view.getUint16(entry + 2) === 1) unicode = cmap + view.getUint32(entry + 4)
  }
  if (unicode < 0 || view.getUint16(unicode) !== 4) throw new Error(`${file} has no Unicode BMP cmap`)
  const segments = view.getUint16(unicode + 6)
  const ends = unicode + 14
  const starts = ends + segments + 2
  const deltas = starts + segments
  const ranges = deltas + segments

  function glyph(code: number): number {
    for (let at = 0; at < segments; at += 2) {
      if (code > view.getUint16(ends + at)) continue
      const start = view.getUint16(starts + at)
      if (code < start) return 0
      const delta = view.getUint16(deltas + at)
      const range = view.getUint16(ranges + at)
      if (range === 0) return (code + delta) & 0xffff
      const found = view.getUint16(ranges + at + range + (code - start) * 2)
      return found === 0 ? 0 : (found + delta) & 0xffff
    }
    return 0
  }

  return (char: string) => {
    const id = glyph(char.codePointAt(0) ?? 0)
    if (id === 0) throw new Error(`${file} has no glyph for «${char}»`)
    return view.getUint16(table('hmtx') + Math.min(id, metrics - 1) * 4) / unitsPerEm
  }
}

const FONTS = { 600: advances('Onest-SemiBold.ttf'), 700: advances('Onest-Bold.ttf') } as const

interface Style {
  size: number
  /** Letter spacing in dp, added after every character. */
  tracking?: number
  weight: 600 | 700
}

const TITLE: Style = { size: type.bodyStrong.size, weight: 700 }
const HINT: Style = { size: type.subhead.size, weight: 600 }
/** The chosen segment is set in callout, the wider of the two. */
const SEGMENT: Style = { size: type.callout.size, weight: 600 }
const TAB: Style = { size: type.caption.size, tracking: type.caption.letterSpacing, weight: 700 }

function width(text: string, style: Style): number {
  const advance = FONTS[style.weight]
  const chars = [...text]
  return (
    chars.reduce((sum, char) => sum + advance(char), 0) * style.size * FONT_SCALE + chars.length * (style.tracking ?? 0)
  )
}

/** Lines the text takes when it breaks only at spaces; a word wider than the line counts as a failure. */
function linesOf(text: string, room: number, style: Style): number {
  const gap = width(' ', style)
  let lines = 1
  let line = 0
  for (const word of text.split(' ')) {
    const wide = width(word, style)
    if (wide > room) return Number.POSITIVE_INFINITY
    if (line === 0) line = wide
    else if (line + gap + wide <= room) line += gap + wide
    else {
      lines += 1
      line = wide
    }
  }
  return lines
}

// The room in a Menu card on a 360 dp phone: the screen gutter and the card padding on both sides,
// then the row: a 40 dp icon, the text, a 52 dp switch or an 18 dp chevron, 12 dp between them
// (ui/row.tsx, ui/controls.tsx). Practice money's title shares its line with a 24 dp (i).
const CARD = SCREEN - 2 * space.screenGutter - 2 * space.cardPadding
const ICON = 40
const TOGGLE = 52
const CHEVRON = 18
const INFO = 24
const BESIDE_TOGGLE = CARD - ICON - TOGGLE - 2 * space['3']
const BESIDE_CHEVRON = CARD - ICON - CHEVRON - 2 * space['3']
const PRACTICE_TITLE = BESIDE_TOGGLE - space['2'] - INFO
/** Three segments in one well: the well's padding, the gaps between them, each segment's padding. */
const ONE_OF_THREE = (CARD - 2 * space['1'] - 2 * space['1']) / 3 - 2 * space['2']
/** The tab bar in the build for people: four tabs across the screen, inside its side padding (ui/tab-bar.tsx). */
const ONE_OF_FOUR_TABS = (SCREEN - 2 * space['2']) / 4

/** A segment's label shrinks to fit (adjustsFontSizeToFit), never below the footnote size. */
const LEAST_SHRINK = type.footnote.size / (type.callout.size * FONT_SCALE)
/** A tab's label shrinks to fit too, never below its own size without large text. */
const LEAST_TAB_SHRINK = 1 / FONT_SCALE

interface Label {
  lines: number
  room: number
  style: Style
  text: string
  what: string
}

function menuLabels(lang: UiLanguage): Label[] {
  const settings = copyIn(SETTINGS_COPY, lang)
  const money = copyIn(MONEY_COPY, lang)
  const safety = copyIn(SAFETY_COPY, lang)
  const title = (what: string, text: string, room: number): Label => ({ lines: 2, room, style: TITLE, text, what })
  const hint = (what: string, text: string, room: number): Label => ({
    lines: Number.POSITIVE_INFINITY,
    room,
    style: HINT,
    text,
    what,
  })
  const segment = (what: string, text: string): Label => ({
    lines: 1,
    room: ONE_OF_THREE / LEAST_SHRINK,
    style: SEGMENT,
    text,
    what,
  })
  return [
    ...FEATURE_KEYS.flatMap((key) => [
      title(`features.${key}.title`, settings.features[key].title, BESIDE_TOGGLE),
      hint(`features.${key}.hint`, settings.features[key].hint, BESIDE_TOGGLE),
    ]),
    hint('needsMoney', settings.needsMoney, BESIDE_TOGGLE),
    title('practice', money.practice, PRACTICE_TITLE),
    hint('practiceHint', money.practiceHint, BESIDE_TOGGLE),
    hint('practiceOnHint', money.practiceOnHint, BESIDE_TOGGLE),
    title('about', settings.about, BESIDE_CHEVRON),
    hint('aboutHint', settings.aboutHint, BESIDE_CHEVRON),
    title('blocked', safety.blocked, BESIDE_CHEVRON),
    hint('blockedHint', safety.blockedHint, BESIDE_CHEVRON),
    title('deleteAccount', safety.deleteAccount, BESIDE_CHEVRON),
    hint('deleteHint', safety.deleteHint, BESIDE_CHEVRON),
    ...Object.entries(settings.base).map(([key, text]) => segment(`base.${key}`, text)),
    ...Object.entries(settings.startTabs).map(([key, text]) => segment(`startTabs.${key}`, text)),
    ...Object.entries(settings.tabs).map(([key, text]) => ({
      lines: 1,
      room: ONE_OF_FOUR_TABS / LEAST_TAB_SHRINK,
      style: TAB,
      text,
      what: `tabs.${key}`,
    })),
  ]
}

describe('the Menu with large text on a narrow phone', () => {
  it('measures with the real font: a wider word takes more room', () => {
    expect(width('Видалити', TITLE)).toBeGreaterThan(width('Гроші', TITLE))
    expect(BESIDE_TOGGLE).toBe(180)
    expect(BESIDE_CHEVRON).toBe(214)
  })

  it.each(UI_LANGUAGES)('%s: every label fits its lines without "…"', (lang) => {
    const over = menuLabels(lang)
      .map((label) => ({ ...label, took: linesOf(label.text, label.room, label.style) }))
      .filter((label) => label.took > label.lines)
      .map((label) => `${label.what} «${label.text}» takes ${label.took} of ${label.lines}`)
    expect(over).toEqual([])
  })
})

describe('the Menu rows wrap instead of cutting', () => {
  const SRC = join(__dirname, '..', '..')
  const source = (path: string) => readFileSync(join(SRC, path), 'utf8')

  const count = (text: string, pattern: RegExp) => (text.match(pattern) ?? []).length

  it.each([
    ['features/my-lunko/ui/my-lunko-card.tsx', 1],
    ['features/cluster/ui/cluster-ui-practice-switch.tsx', 1],
    ['features/settings/settings-feature-entry.tsx', 3],
  ])('%s gives each row title two lines and the line under it whole', (path, rows) => {
    const text = source(path)
    expect(count(text, /<Row\b/g)).toBe(rows)
    expect(count(text, /\btitleLines=\{2\}/g)).toBe(rows)
    expect(count(text, /\bsubtitleLines=\{0\}/g)).toBe(rows)
  })

  it('shrinks a segment label to fit rather than cut it', () => {
    expect(source('ui/controls.tsx')).toMatch(/<Txt\s+adjustsFontSizeToFit\s+numberOfLines=\{1\}/)
  })

  it('shrinks a tab label to fit rather than cut it', () => {
    expect(source('ui/tab-bar.tsx')).toContain(
      '<Txt adjustsFontSizeToFit color={color} numberOfLines={1} variant="caption">',
    )
  })
})
