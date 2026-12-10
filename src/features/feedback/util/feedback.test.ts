import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from '@jest/globals'

import {
  buildFeedback,
  deviceFacts,
  encodeWithin,
  factsLine,
  failureOf,
  FEEDBACK_KINDS,
  FEEDBACK_MAX_BYTES,
  FEEDBACK_MAX_IMAGE_BYTES,
  FEEDBACK_MAX_IMAGES,
  FEEDBACK_MAX_TEXT,
  type FeedbackInput,
  feedbackProblem,
  fitSize,
  type FitSize,
} from '@/features/feedback/util/feedback'

const DEVICE = { app: '0.1.0 (1)', language: 'uk', model: 'Solana Seeker', os: 'Android 15' }

function input(change: Partial<FeedbackInput> = {}): FeedbackInput {
  return { device: DEVICE, images: [], kind: 'broken', reply: false, text: 'The QR scanner is slow', ...change }
}

/** A base64 text that decodes to `bytes` bytes. */
function base64Of(bytes: number): string {
  return Buffer.alloc(bytes, 7).toString('base64')
}

describe('feedback', () => {
  it('builds the very text Edge reads, and nothing else', () => {
    const text = buildFeedback(input({ images: ['/9j/AA=='], reply: true }))
    expect(JSON.parse(text)).toEqual({
      device: DEVICE,
      images: ['/9j/AA=='],
      kind: 'broken',
      reply: true,
      text: 'The QR scanner is slow',
      v: 1,
    })
    // No @name, no wallet, no chat: Edge adds the name itself, and only with the tick.
    expect(Object.keys(JSON.parse(text)).sort()).toEqual(['device', 'images', 'kind', 'reply', 'text', 'v'])
  })

  it('refuses an empty, a too long or a too heavy feedback before it is built', () => {
    expect(feedbackProblem(input({ text: '  \n ' }))).toBe('empty')
    expect(feedbackProblem(input({ text: 'a'.repeat(FEEDBACK_MAX_TEXT) }))).toBeNull()
    expect(feedbackProblem(input({ text: 'a'.repeat(FEEDBACK_MAX_TEXT + 1) }))).toBe('too_long')
    expect(feedbackProblem(input({ images: ['a', 'b', 'c', 'd'] }))).toBe('too_many_images')
    expect(feedbackProblem(input({ images: [base64Of(FEEDBACK_MAX_IMAGE_BYTES)] }))).toBeNull()
    expect(feedbackProblem(input({ images: [base64Of(FEEDBACK_MAX_IMAGE_BYTES + 1)] }))).toBe('too_big')
    expect(() => buildFeedback(input({ text: '' }))).toThrow('feedback: empty')
  })

  it('fits three of the largest screenshots and the longest text into the budget', () => {
    const images = Array.from({ length: FEEDBACK_MAX_IMAGES }, () => base64Of(FEEDBACK_MAX_IMAGE_BYTES))
    const text = buildFeedback(input({ images, text: 'ї'.repeat(FEEDBACK_MAX_TEXT) }))
    expect(Buffer.byteLength(text, 'utf8')).toBeLessThanOrEqual(FEEDBACK_MAX_BYTES)
  })

  it('sends a text Edge can read: no U+0000 and no half of a surrogate pair', () => {
    const text = buildFeedback(input({ text: 'a\u0000b\ud800c 🙂' }))
    expect(JSON.parse(text).text).toBe('a�b�c 🙂')
  })

  it('keeps one budget with Lunko Edge', () => {
    const edge = readFileSync(join(__dirname, '../../../../server/edge/src/feedback.ts'), 'utf8')
    const valueOf = (name: string) => {
      const expression = new RegExp(`^export const ${name} = ([0-9_ *]+)$`, 'm').exec(edge)?.[1]
      if (!expression) throw new Error(`${name} is not in server/edge/src/feedback.ts`)
      return expression.split('*').reduce((product, factor) => product * Number(factor.trim().replace(/_/g, '')), 1)
    }
    expect(valueOf('FEEDBACK_MAX_TEXT')).toBe(FEEDBACK_MAX_TEXT)
    expect(valueOf('FEEDBACK_MAX_IMAGES')).toBe(FEEDBACK_MAX_IMAGES)
    expect(valueOf('FEEDBACK_MAX_IMAGE_BYTES')).toBe(FEEDBACK_MAX_IMAGE_BYTES)
    expect(valueOf('FEEDBACK_MAX_BYTES')).toBe(FEEDBACK_MAX_BYTES)
    expect(edge).toContain(`export const FEEDBACK_KINDS = [${FEEDBACK_KINDS.map((kind) => `'${kind}'`).join(', ')}]`)
  })

  it('names the phone in the forms Edge accepts', () => {
    expect(
      deviceFacts({
        appVersion: '0.1.0',
        brand: 'google',
        build: 12,
        language: 'de',
        model: 'Pixel 8',
        os: 'android',
        osVersion: '15',
      }),
    ).toEqual({ app: '0.1.0 (12)', language: 'de', model: 'Google Pixel 8', os: 'Android 15' })
    // A model that names its brand keeps its own words; odd signs become spaces.
    expect(
      deviceFacts({ brand: 'Xiaomi', language: 'uk', model: 'Xiaomi 14T Pro™', os: 'android', osVersion: '14.0.1' }),
    ).toEqual({
      app: '0.0.0',
      language: 'uk',
      model: 'Xiaomi 14T Pro',
      os: 'Android 14.0.1',
    })
    // Nothing usable: plain words, never an empty field Edge would refuse.
    expect(deviceFacts({ brand: '', language: 'x', model: '☂', os: 'android' })).toEqual({
      app: '0.0.0',
      language: 'en',
      model: 'Android',
      os: 'Android 0',
    })
    expect(deviceFacts({ idiom: 'pad', language: 'en', os: 'ios', osVersion: '18.2' })).toMatchObject({
      model: 'iPad',
      os: 'iPadOS 18.2',
    })
  })

  it('fits a picture by its long side and never makes it larger', () => {
    expect(fitSize(1080, 2400, 1600)).toEqual({ height: 1600 })
    expect(fitSize(2400, 1080, 1600)).toEqual({ width: 1600 })
    expect(fitSize(720, 1280, 1600)).toBeNull()
    expect(fitSize(0, 0, 1600)).toBeNull()
  })

  it('always draws the picture again, and smaller until it fits the budget', async () => {
    const tries: { size: FitSize; quality: number }[] = []
    const shot = await encodeWithin(1080, 2400, async (size, quality) => {
      tries.push({ quality, size })
      return { base64: base64Of(tries.length < 3 ? FEEDBACK_MAX_IMAGE_BYTES + 1 : 1000) }
    })
    expect(shot?.base64).toBe(base64Of(1000))
    expect(tries).toEqual([
      { quality: 0.7, size: { height: 1600 } },
      { quality: 0.5, size: { height: 1600 } },
      { quality: 0.5, size: { height: 1200 } },
    ])

    // A small picture is drawn again too: what goes is never the original file.
    const small: number[] = []
    await encodeWithin(400, 300, async (_size, quality) => {
      small.push(quality)
      return { base64: base64Of(10) }
    })
    expect(small).toEqual([0.7])

    // Nothing fits: no picture, never an oversized one.
    await expect(
      encodeWithin(4000, 3000, async () => ({ base64: base64Of(FEEDBACK_MAX_IMAGE_BYTES + 1) })),
    ).resolves.toBeNull()
  })

  it('shows the phone in one line, the language by its own name', () => {
    expect(factsLine(DEVICE, 'Українська')).toBe('Solana Seeker · Android 15 · LUNKO 0.1.0 (1) · Українська')
  })

  it('says why feedback did not go in the words of the screen, never in Edge codes', () => {
    expect(failureOf('rate_limited')).toBe('busy')
    expect(failureOf('feedback_busy')).toBe('busy')
    expect(failureOf('feedback_unavailable')).toBe('unavailable')
    expect(failureOf('feedback_off')).toBe('unavailable')
    expect(failureOf(null)).toBe('failed')
  })
})
