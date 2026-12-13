// Client addresses as networks. One home or phone gets a whole IPv6 /64, so every per-address limit
// counts an IPv6 client by its /64 and an IPv4 client by its address. A value that is not an IP
// address at all is counted in one shared bucket, never under a string the caller can vary.

import { isIPv4, isIPv6 } from 'node:net'

import type { LimitKey } from './rate-limit.ts'

/** The one bucket for every client whose address cannot be read. */
export const UNPARSED_NETWORK = 'unparsed'

/**
 * The daily counters of a client: an IPv4 address and its /24; an IPv6 /64 (one home or phone), /56
 * and /48; anything else as it is (`other`).
 */
export type NetworkBucket = 'v4' | 'v4_24' | 'v6_64' | 'v6_56' | 'v6_48' | 'other'

/** The eight 16-bit groups of a valid IPv6 address (an embedded IPv4 tail takes the last two). */
function ipv6Groups(address: string): number[] {
  const [left = '', right = ''] = address.includes('::') ? address.split('::') : [address, '']
  const parts = (side: string) =>
    (side ? side.split(':') : []).flatMap((group) => {
      if (!group.includes('.')) return [Number.parseInt(group, 16)]
      const [a = 0, b = 0, c = 0, d = 0] = group.split('.').map(Number)
      return [(a << 8) | b, (c << 8) | d]
    })
  const head = parts(left)
  const tail = parts(right)
  return [...head, ...Array<number>(Math.max(0, 8 - head.length - tail.length)).fill(0), ...tail]
}

/**
 * One canonical form of a client address as a header or a socket gives it: trimmed, lower case,
 * without brackets, port or zone id, and an IPv4 address mapped into IPv6 as the IPv4 address itself.
 * Null when it is not an IP address.
 */
export function normalizeAddress(raw: string): string | null {
  let value = raw.trim().toLowerCase()
  if (value.length === 0 || value.length > 100) return null
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(value)
  if (bracketed) value = bracketed[1] as string
  else if (/^\d{1,3}(?:\.\d{1,3}){3}:\d{1,5}$/.test(value)) value = value.slice(0, value.lastIndexOf(':'))
  value = value.replace(/%.*$/, '')
  if (isIPv4(value)) return value
  if (!isIPv6(value)) return null
  const groups = ipv6Groups(value)
  // ::ffff:a.b.c.d, in either spelling, is the IPv4 client a.b.c.d.
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const [high = 0, low = 0] = groups.slice(6)
    return [high >> 8, high & 0xff, low >> 8, low & 0xff].join('.')
  }
  return value
}

/**
 * The networks a client address belongs to, narrowest first: the address itself (an IPv4 address; an
 * IPv6 address by its /64, since one home or phone gets a whole /64), then an IPv4 /24, or an IPv6 /56
 * and /48. Vercel passes no autonomous-system number, so a whole provider cannot be counted as one.
 */
export function clientNetworks(ip: string): { bucket: NetworkBucket; network: string }[] {
  const address = normalizeAddress(ip)
  if (address === null) return [{ bucket: 'other', network: ip.trim().toLowerCase() }]
  if (isIPv4(address)) {
    return [
      { bucket: 'v4', network: address },
      { bucket: 'v4_24', network: `${address.split('.').slice(0, 3).join('.')}.0/24` },
    ]
  }
  const [a = 0, b = 0, c = 0, d = 0] = ipv6Groups(address)
  const hex = (groups: number[]) => groups.map((group) => group.toString(16)).join(':')
  return [
    { bucket: 'v6_64', network: `${hex([a, b, c, d])}::/64` },
    { bucket: 'v6_56', network: `${hex([a, b, c, d & 0xff00])}::/56` },
    { bucket: 'v6_48', network: `${hex([a, b, c])}::/48` },
  ]
}

/** The network a client address counts as for the per-address limit: an IPv4 address, an IPv6 /64. */
export function clientNetwork(ip: string): string {
  return (clientNetworks(ip)[0] as { network: string }).network
}

/**
 * The key of a client in an in-memory limit: its network, or the one shared bucket when the address
 * cannot be read.
 */
export function limitKey(ip: string): string {
  return normalizeAddress(ip) === null ? UNPARSED_NETWORK : clientNetwork(ip)
}

/** How many times the per-client limit all the /64s of one IPv6 /48 may take together. */
export const IPV6_48_SCALE = 16

/**
 * The keys of a client in an in-memory limit, widest first. An IPv6 client counts in its /48 too: a /48
 * holds 65 536 /64s and is easy to come by, and without it one network could fill a limiter with keys
 * of its own until new clients shared one overflow bucket. An IPv4 address is never that cheap.
 */
export function limitKeys(ip: string): LimitKey[] {
  const key = limitKey(ip)
  const wide = key.endsWith('/64') ? clientNetworks(ip).find((entry) => entry.bucket === 'v6_48') : undefined
  return wide
    ? [
        { key: wide.network, scale: IPV6_48_SCALE },
        { key, scale: 1 },
      ]
    : [{ key, scale: 1 }]
}
