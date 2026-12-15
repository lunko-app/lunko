import { MARKET_EDGE_URL } from '@/core/config'

/**
 * The address a token logo is drawn from: always through Lunko Edge, so the phone never calls an image host itself.
 * Edge fetches only the market's image hosts; anything else gets no picture and the logo falls back to its letter.
 */
export function logoThroughEdge(image: string | null): string | null {
  if (!image) return null
  if (image.startsWith(`${MARKET_EDGE_URL}/logo?`)) return image
  if (!image.startsWith('https://')) return null
  return `${MARKET_EDGE_URL}/logo?u=${encodeURIComponent(image)}`
}
