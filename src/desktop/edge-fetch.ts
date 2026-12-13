import { fetch as shellFetch } from '@tauri-apps/plugin-http'

import { insideDesktopShell } from '@/adapters/storage/local-store'
import { EDGE_URL, MARKET_EDGE_URL } from '@/core/config'

// Inside the desktop shell the window's own address is not one Lunko Edge serves to browsers, so a
// request from the window would be refused there. Requests to Lunko Edge go through the shell's HTTP
// client instead: the shell allows Lunko Edge and nothing else (desktop/src-tauri/capabilities).
// Every other request stays the window's own, under the window's content security policy.

function urlOf(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input
  if (input instanceof URL) return input.href
  return input.url
}

/** Sends Lunko Edge requests through the desktop shell; does nothing outside it. */
export function routeEdgeThroughShell(): void {
  if (!insideDesktopShell()) return
  const edge = new Set([new URL(EDGE_URL).origin, new URL(MARKET_EDGE_URL).origin])
  const windowFetch = globalThis.fetch.bind(globalThis)
  globalThis.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    let origin: string | null = null
    try {
      origin = new URL(urlOf(input), globalThis.location?.href).origin
    } catch {
      origin = null
    }
    return origin !== null && edge.has(origin)
      ? shellFetch(input, init ? { ...init } : undefined)
      : windowFetch(input, init)
  }
}
