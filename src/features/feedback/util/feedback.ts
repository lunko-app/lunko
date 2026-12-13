import { keepable } from '@/features/chats/util/report'

// Feedback to the LUNKO team: what does not work, what is awkward, or an idea, with
// up to three screenshots the person picked. The phone builds the very text that goes and shows it
// before sending; nothing else leaves the phone with it: no logs, no chats, no wallet address. Lunko
// Edge reads the same format strictly (server/edge/src/feedback.ts) and forwards it to the team's
// Telegram, keeping none of it.

export const FEEDBACK_KINDS = ['broken', 'awkward', 'idea'] as const
export type FeedbackKind = (typeof FEEDBACK_KINDS)[number]

/** One budget with Lunko Edge (server/edge/src/feedback.ts): the text in UTF-16 units, as Edge counts it. */
export const FEEDBACK_MAX_TEXT = 2000
export const FEEDBACK_MAX_IMAGES = 3
/** One screenshot after the phone re-encoded it, in bytes. */
export const FEEDBACK_MAX_IMAGE_BYTES = 700 * 1024
/** The whole feedback text in UTF-8, screenshots included. */
export const FEEDBACK_MAX_BYTES = 3 * 1024 * 1024

/** The facts about the phone that go with feedback, each in the form Edge accepts. */
export interface FeedbackDevice {
  model: string
  os: string
  app: string
  language: string
}

export interface FeedbackInput {
  kind: FeedbackKind
  text: string
  /** The screenshots as base64 JPEG, already re-encoded on the phone without metadata. */
  images: string[]
  device: FeedbackDevice
  /** Whether the team may answer: Edge then adds the @name it reads for the signing key itself. */
  reply: boolean
}

/** Why feedback cannot go yet. */
export type FeedbackProblem = 'empty' | 'too_long' | 'too_many_images' | 'too_big'

const MODEL = /^[\p{L}\p{N}][\p{L}\p{N} ._()+,/-]{0,63}$/u
const OS = /^(Android|iOS|iPadOS) [0-9]{1,3}(\.[0-9]{1,3}){0,2}$/
const APP = /^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}( \([0-9]{1,9}\))?$/
const LANGUAGE = /^[a-z]{2,3}(-[A-Za-z]{2,4})?$/

function base64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return Math.floor((base64.length * 3) / 4) - padding
}

function utf8Bytes(text: string): number {
  let bytes = 0
  for (const char of text) {
    const point = char.codePointAt(0) ?? 0
    bytes += point < 0x80 ? 1 : point < 0x800 ? 2 : point < 0x10000 ? 3 : 4
  }
  return bytes
}

/** The text as it goes: U+0000 and half of a surrogate pair become U+FFFD, as Edge cannot keep them. */
export function feedbackSaid(text: string): string {
  return keepable(text)
}

export function feedbackProblem(input: FeedbackInput): FeedbackProblem | null {
  const said = feedbackSaid(input.text)
  if (said.trim().length === 0) return 'empty'
  if (said.length > FEEDBACK_MAX_TEXT) return 'too_long'
  if (input.images.length > FEEDBACK_MAX_IMAGES) return 'too_many_images'
  if (input.images.some((image) => base64Bytes(image) > FEEDBACK_MAX_IMAGE_BYTES)) return 'too_big'
  return null
}

/**
 * The feedback text the device key signs and Edge reads: version 1, the fields in a fixed order. A
 * feedback with a problem is never built.
 */
export function buildFeedback(input: FeedbackInput): string {
  const problem = feedbackProblem(input)
  if (problem) throw new Error(`feedback: ${problem}`)
  const text = JSON.stringify({
    device: input.device,
    images: input.images,
    kind: input.kind,
    reply: input.reply,
    text: feedbackSaid(input.text),
    v: 1,
  })
  if (utf8Bytes(text) > FEEDBACK_MAX_BYTES) throw new Error('feedback: too_big')
  return text
}

/** A screenshot as it goes: re-encoded on the phone, so the picture's own metadata is gone. */
export interface Screenshot {
  /** Names the shot on the screen while it is picked. */
  id: string
  /** The re-encoded picture as a data address, for the thumbnail: no file of it stays on the phone. */
  uri: string
  base64: string
  width: number
  height: number
}

/** The new size for a picture: its long side at most `long`; null keeps the size. */
export type FitSize = { width: number } | { height: number } | null

export function fitSize(width: number, height: number, long: number): FitSize {
  if (!(width > 0 && height > 0) || Math.max(width, height) <= long) return null
  return width >= height ? { width: long } : { height: long }
}

/** Each try is smaller than the last, until the picture fits Edge's budget. A phone screenshot fits the first. */
const ENCODE_STEPS = [
  { long: 1600, quality: 0.7 },
  { long: 1600, quality: 0.5 },
  { long: 1200, quality: 0.5 },
  { long: 900, quality: 0.4 },
] as const

/**
 * Re-encodes a picked picture as JPEG until it fits: always at least once, so that what goes is a
 * new picture the phone drew, without the original's date, camera or place. Null when no try fits.
 */
export async function encodeWithin<T extends { base64: string }>(
  width: number,
  height: number,
  encode: (size: FitSize, quality: number) => Promise<T>,
): Promise<T | null> {
  for (const step of ENCODE_STEPS) {
    const shot = await encode(fitSize(width, height, step.long), step.quality)
    if (shot.base64.length > 0 && base64Bytes(shot.base64) <= FEEDBACK_MAX_IMAGE_BYTES) return shot
  }
  return null
}

/** The facts about the phone in one line, as the sheet shows them: the language by its own name. */
export function factsLine(device: FeedbackDevice, languageName: string): string {
  return `${device.model} · ${device.os} · LUNKO ${device.app} · ${languageName}`
}

/** Why feedback did not go, as the screen says it: too much today, the team cannot be reached now, or no internet. */
export type FeedbackFailure = 'busy' | 'unavailable' | 'failed'

/** `busyCode`: the code of Edge's try-again-later answer; null for any other failure. */
export function failureOf(busyCode: string | null): FeedbackFailure {
  if (busyCode === null) return 'failed'
  return busyCode === 'rate_limited' || busyCode === 'feedback_busy' ? 'busy' : 'unavailable'
}

/** What the phone says about itself, before it is shaped into the forms Edge accepts. */
export interface DeviceSource {
  os: 'android' | 'ios' | string
  /** Android: `Platform.constants.Brand` and `.Model`; iOS has no model, only `interfaceIdiom`. */
  brand?: string
  model?: string
  idiom?: string
  /** Android: `Platform.constants.Release`; iOS: `Platform.Version`. */
  osVersion?: string | number
  appVersion?: string
  build?: string | number
  language: string
}

function modelOf(source: DeviceSource): string {
  if (source.os === 'ios') return source.idiom === 'pad' ? 'iPad' : 'iPhone'
  const brand = (source.brand ?? '').trim()
  const model = (source.model ?? '').trim()
  // "google" + "Pixel 8" reads "Google Pixel 8"; a model that already names its brand keeps its own words.
  const named = model.toLowerCase().startsWith(brand.toLowerCase())
    ? model
    : `${brand.charAt(0).toUpperCase()}${brand.slice(1)} ${model}`
  const shaped = named
    .replace(/[^\p{L}\p{N} ._()+,/-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 64)
    .trim()
  return MODEL.test(shaped) ? shaped : source.os === 'android' ? 'Android' : 'Phone'
}

function osOf(source: DeviceSource): string {
  const name = source.os === 'ios' ? (source.idiom === 'pad' ? 'iPadOS' : 'iOS') : 'Android'
  const version = /^[0-9]{1,3}(\.[0-9]{1,3}){0,2}/.exec(String(source.osVersion ?? ''))?.[0]
  const os = `${name} ${version ?? '0'}`
  return OS.test(os) ? os : `${name} 0`
}

function appOf(source: DeviceSource): string {
  const version = /^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$/.exec((source.appVersion ?? '').trim())?.[0] ?? '0.0.0'
  const build = String(source.build ?? '').trim()
  const app = /^[0-9]{1,9}$/.test(build) ? `${version} (${build})` : version
  return APP.test(app) ? app : version
}

/** The phone's model, system, LUNKO's version and the interface language, in the forms Edge accepts. */
export function deviceFacts(source: DeviceSource): FeedbackDevice {
  const language = LANGUAGE.test(source.language) ? source.language : 'en'
  return { app: appOf(source), language, model: modelOf(source), os: osOf(source) }
}
