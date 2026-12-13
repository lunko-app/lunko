import { openSystemUrl } from './open-system-url'

// Links that come from a server answer, a message or any other source the app does not write itself
// open only as plain https pages: never another app's scheme, a file, a script or an address that
// carries a user name or a password. The check is plain text matching, the same on the phone and in
// tests: React Native's URL class does not validate what it is given.

const MAX_URL_LENGTH = 2048
/** A host name with at least one dot, in plain ASCII (an international name comes as punycode). */
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i
const PORT = /^\d{1,5}$/

/** The address when it may open as an https page, or null. */
export function externalUrl(url: unknown): string | null {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_URL_LENGTH) return null
  // Spaces, control characters and backslashes are never part of a link we open; a backslash
  // would let a browser read another host than the one checked here.
  if (/[\u0000-\u0020\u007f-\u009f\\]/.test(url)) return null
  const scheme = /^https:\/\//i.exec(url)
  if (!scheme) return null
  const rest = url.slice(scheme[0].length)
  const authority = rest.split(/[/?#]/, 1)[0] ?? ''
  // A user name or a password comes before an `@`: never.
  if (authority.includes('@')) return null
  const colon = authority.lastIndexOf(':')
  const host = colon < 0 ? authority : authority.slice(0, colon)
  const port = colon < 0 ? null : authority.slice(colon + 1)
  if (!HOST.test(host)) return null
  if (port !== null && (!PORT.test(port) || Number(port) > 65535)) return null
  return url
}

/** Opens `url` when it is a plain https address; returns whether it did. Never throws. */
export async function openExternal(url: string): Promise<boolean> {
  const safe = externalUrl(url)
  if (safe === null) return false
  try {
    await openSystemUrl(safe)
    return true
  } catch {
    return false
  }
}

/**
 * Opens a link the person saved or typed: a plain http address opens as its https page, since the
 * app opens no plain-HTTP page. Returns whether it opened, so the screen can say when it did not.
 */
export async function openPersonalLink(url: string): Promise<boolean> {
  const plain = /^http:\/\//i.exec(url)
  return openExternal(plain ? `https://${url.slice(plain[0].length)}` : url)
}
