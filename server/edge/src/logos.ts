import { HttpError, UpstreamError } from './http.ts'

// Token logos reach the app through Edge, so a phone never calls an image host itself: the host sees Edge, not the
// person. Only the image hosts the market answers carry are fetched, never a redirect, never more than a small
// file, and the answer's type comes from the file's own first bytes (PNG, JPEG, GIF or WebP), never from the host.

type Fetch = typeof fetch

/** The hosts the market data names token images on. Any other address is refused before anything is fetched. */
export const LOGO_HOSTS: ReadonlySet<string> = new Set([
  'assets.coingecko.com',
  'assets.geckoterminal.com',
  'coin-images.coingecko.com',
])

/** A logo is a small square picture: anything larger is not one. */
export const LOGO_MAX_BYTES = 256 * 1024

export type LogoType = 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'

/** The image address a request names, or an error the app never shows: its logo then falls back to letters. */
export function logoSource(raw: string | null): URL {
  if (!raw || raw.length > 512) throw new HttpError(400, 'invalid_query', 'u (an image address) is required')
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new HttpError(400, 'invalid_query', 'u is not an address')
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port || !LOGO_HOSTS.has(url.hostname)) {
    throw new HttpError(400, 'invalid_query', 'u is not a known image address')
  }
  return url
}

/** The picture's type read from its first bytes; null for anything else (an SVG, a page, a script). */
export function sniffLogo(bytes: Uint8Array): LogoType | null {
  const starts = (...values: number[]) => values.every((value, index) => bytes[index] === value)
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return 'image/png'
  if (starts(0xff, 0xd8, 0xff)) return 'image/jpeg'
  if (starts(0x47, 0x49, 0x46, 0x38)) return 'image/gif'
  const riff = starts(0x52, 0x49, 0x46, 0x46)
  const webp = bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  return riff && webp ? 'image/webp' : null
}

async function readCapped(response: Response): Promise<Uint8Array> {
  const declared = Number(response.headers.get('content-length') ?? '0')
  if (declared > LOGO_MAX_BYTES) throw new HttpError(502, 'logo_too_large', 'the image is too large')
  const reader = response.body?.getReader()
  if (!reader) return new Uint8Array(0)
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > LOGO_MAX_BYTES) {
      await reader.cancel().catch(() => undefined)
      throw new HttpError(502, 'logo_too_large', 'the image is too large')
    }
    parts.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const part of parts) {
    bytes.set(part, offset)
    offset += part.byteLength
  }
  return bytes
}

/** Fetches one logo: the bytes and the type they show, or an error with no host, status or body in it. */
export async function fetchLogo(url: URL, fetchImpl: Fetch = fetch): Promise<{ bytes: Uint8Array; type: LogoType }> {
  let response: Response
  try {
    response = await fetchImpl(url.toString(), {
      headers: { accept: 'image/png, image/jpeg, image/gif, image/webp' },
      redirect: 'error',
      signal: AbortSignal.timeout(8_000),
    })
  } catch {
    throw new UpstreamError(0)
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined)
    throw new UpstreamError(response.status)
  }
  const bytes = await readCapped(response)
  const type = sniffLogo(bytes)
  if (!type) throw new HttpError(502, 'not_an_image', 'the address does not hold a picture')
  return { bytes, type }
}
