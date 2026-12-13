import { type Invite, readInvite } from '@/features/chats/util/invite'

// Every address that opens the app from outside (another app, a web page, the system camera) is
// decided here, before the router sees it. Only two kinds get through:
//   - an invite, `https://lunko.app/i/…` or `lunko://chats/invite?…`, which the caller turns into the
//     invite screen (or keeps until sign-in);
//   - a short list of routes meant to be opened from outside, each with only the parameters it
//     expects, as short strings.
// Everything else lands on the start screen. A link can never open a screen with names, symbols,
// images, amounts or addresses of its own choosing.
//
// The same function also sees the app's own launch address at a cold start; that one is kept as it
// is, so a normal launch lands exactly where it always did.

/** A longer address is not ours. */
const MAX_LINK_LENGTH = 2048
/** A parameter value is a short word, never a text. */
const MAX_PARAM_LENGTH = 32

/** The app's own scheme. Other schemes, and the web, never open a screen. */
const OUR_SCHEME = 'lunko'
/** The path part of an address: plain lower-case segments, nothing encoded, no `.` or `..`. */
const PLAIN_PATH = /^[a-z0-9-]+(?:\/[a-z0-9-]+)*$/
/** A language code such as `de` or `pt-br`. */
const LANGUAGE_CODE = /^[a-z]{2,3}(?:-[a-z0-9]{2,8})?$/

interface AllowedRoute {
  /** The router path, without the leading slash. */
  readonly path: string
  /** The parameters this route reads, each with the shape its value must have. */
  readonly params: Readonly<Record<string, RegExp>>
  /** Opened only on a phone where a tester turned developer mode on. */
  readonly developerOnly: boolean
}

/**
 * The routes a link may open. The two tools switch the language for a tester walking every interface
 * language (they change nothing else); they exist only in development builds, and only open with
 * developer mode on.
 */
const ALLOWED_ROUTES: readonly AllowedRoute[] = [
  { developerOnly: true, params: { code: LANGUAGE_CODE }, path: 'tools/language' },
  { developerOnly: true, params: { code: LANGUAGE_CODE }, path: 'tools/welcome' },
]

export interface IncomingLinkOptions {
  /** The app's own launch address (`Linking.createURL('/')`), kept as it is. */
  readonly launchUrl?: string
  /** Whether developer mode is on in a build that has the device tools. */
  readonly developerMode?: boolean
}

export type IncomingLink =
  /** Our invite: the caller opens it, or keeps it until sign-in. */
  | { readonly kind: 'invite'; readonly invite: Invite }
  /** The app's own launch address: hand it to the router unchanged. */
  | { readonly kind: 'launch' }
  /** A router path to open: `/` or one of the allowed routes with its checked parameters. */
  | { readonly kind: 'open'; readonly href: string }

const START: IncomingLink = { href: '/', kind: 'open' }

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '))
  } catch {
    return null
  }
}

/** The first value of each parameter, decoded; a parameter that does not decode is left out. */
function readQuery(query: string): Map<string, string> {
  const values = new Map<string, string>()
  for (const pair of query.split('&')) {
    if (!pair) continue
    const at = pair.indexOf('=')
    const key = safeDecode(at < 0 ? pair : pair.slice(0, at))
    const value = safeDecode(at < 0 ? '' : pair.slice(at + 1))
    if (key === null || value === null || values.has(key)) continue
    values.set(key, value)
  }
  return values
}

/** Decides what an address that opens the app may open. Never throws. */
export function decideIncomingLink(raw: unknown, options: IncomingLinkOptions = {}): IncomingLink {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > MAX_LINK_LENGTH) return START
  if (options.launchUrl !== undefined && raw === options.launchUrl) return { kind: 'launch' }

  try {
    const invite = readInvite(raw)
    if (invite) return { invite, kind: 'invite' }
  } catch {
    return START
  }

  const text = raw.trim()
  // `lunko:` in any case, then any number of slashes: `lunko://x`, `lunko:///x` and `LUNKO://x` alike.
  const scheme = /^([a-z][a-z0-9+.-]*):\/*/i.exec(text)
  if (!scheme || scheme[1].toLowerCase() !== OUR_SCHEME) return START
  const rest = text.slice(scheme[0].length)
  const end = rest.search(/[?#]/)
  const path = (end < 0 ? rest : rest.slice(0, end)).replace(/\/$/, '')
  if (path === '') return START
  if (!PLAIN_PATH.test(path)) return START

  const route = ALLOWED_ROUTES.find((item) => item.path === path)
  if (!route || (route.developerOnly && options.developerMode !== true)) return START

  const queryStart = rest.indexOf('?')
  const fragmentStart = rest.indexOf('#')
  const query =
    queryStart < 0 || (fragmentStart >= 0 && fragmentStart < queryStart)
      ? ''
      : rest.slice(queryStart + 1, fragmentStart > queryStart ? fragmentStart : undefined)
  const given = readQuery(query)
  const kept: string[] = []
  for (const [name, shape] of Object.entries(route.params)) {
    const value = given.get(name)
    if (value === undefined || value.length > MAX_PARAM_LENGTH || !shape.test(value)) continue
    kept.push(`${encodeURIComponent(name)}=${encodeURIComponent(value)}`)
  }
  return { href: `/${route.path}${kept.length > 0 ? `?${kept.join('&')}` : ''}`, kind: 'open' }
}
