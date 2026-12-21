/**
 * Browser-safe classification of IP-literal hostnames. This mirrors the
 * helper's network checks for callers that cannot use Node built-ins (for
 * example renderer-side magnet validation). Hostnames are not resolved here;
 * the torrent helper performs the authoritative DNS-backed validation.
 */

function parseIpv4Octets(address: string): [number, number, number, number] | null {
  const parts = address.split('.')
  if (parts.length !== 4) return null
  const octets: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const value = Number(part)
    if (!Number.isInteger(value) || value < 0 || value > 255) return null
    octets.push(value)
  }
  return octets as [number, number, number, number]
}

function parseIpv6Groups(input: string): number[] | null {
  const address = input.split('%')[0]?.toLowerCase() ?? ''
  if (address.length === 0) return null

  let working = address
  if (working.includes('.')) {
    const lastColon = working.lastIndexOf(':')
    if (lastColon === -1) return null
    const ipv4Tail = parseIpv4Octets(working.slice(lastColon + 1))
    if (!ipv4Tail) return null
    const high = ((ipv4Tail[0] << 8) | ipv4Tail[1]).toString(16)
    const low = ((ipv4Tail[2] << 8) | ipv4Tail[3]).toString(16)
    working = `${working.slice(0, lastColon + 1)}${high}:${low}`
  }

  const halves = working.split('::')
  if (halves.length > 2) return null
  const parseGroups = (part: string): number[] | null => {
    if (part.length === 0) return []
    const groups: number[] = []
    for (const token of part.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null
      groups.push(parseInt(token, 16))
    }
    return groups
  }

  if (halves.length === 2) {
    const head = parseGroups(halves[0] ?? '')
    const tail = parseGroups(halves[1] ?? '')
    if (!head || !tail) return null
    const missing = 8 - head.length - tail.length
    if (missing < 1) return null
    return [...head, ...Array.from({ length: missing }, () => 0), ...tail]
  }

  const groups = parseGroups(working)
  return groups && groups.length === 8 ? groups : null
}

function isBlockedIpv4(octets: readonly [number, number, number, number]): boolean {
  const [first, second, third] = octets
  if (first === 0 || first === 10 || first === 127 || first >= 224) return true
  if (first === 100 && second >= 64 && second <= 127) return true
  if (first === 169 && second === 254) return true
  if (first === 172 && second >= 16 && second <= 31) return true
  if (first === 192 && second === 0 && (third === 0 || third === 2)) return true
  if (first === 192 && second === 88 && third === 99) return true
  if (first === 192 && second === 168) return true
  if (first === 198 && (second === 18 || second === 19)) return true
  if (first === 198 && second === 51 && third === 100) return true
  if (first === 203 && second === 0 && third === 113) return true
  return false
}

function isBlockedIpv6(groups: readonly number[]): boolean {
  const [first = 0, second = 0, third = 0, fourth = 0] = groups
  // IPv4-mapped (::ffff:0:0/96): classify the embedded IPv4 address.
  if (
    groups.slice(0, 5).every((value) => value === 0) &&
    groups[5] === 0xffff &&
    groups[6] !== undefined &&
    groups[7] !== undefined
  ) {
    const high = groups[6]
    const low = groups[7]
    return isBlockedIpv4([high >> 8, high & 0xff, low >> 8, low & 0xff])
  }
  // IPv4-compatible and unspecified/loopback (::/96).
  if (groups.slice(0, 6).every((value) => value === 0)) return true
  // 6to4 (2002::/16).
  if (first === 0x2002) return true
  // 2001::/23 covers Teredo and IETF protocol assignments.
  if (first === 0x2001 && second <= 0x01ff) return true
  // Documentation (2001:db8::/32).
  if (first === 0x2001 && second === 0x0db8) return true
  // NAT64 well-known (64:ff9b::/96) and local-use (64:ff9b:1::/48).
  if (first === 0x0064 && second === 0xff9b && third <= 1) return true
  // Discard-only (100::/64).
  if (first === 0x0100 && second === 0 && third === 0 && fourth === 0) return true
  // Unique local (fc00::/7), link-local (fe80::/10), site-local (fec0::/10).
  if ((first & 0xfe00) === 0xfc00) return true
  if ((first & 0xffc0) === 0xfe80 || (first & 0xffc0) === 0xfec0) return true
  // Multicast (ff00::/8).
  return (first & 0xff00) === 0xff00
}

/**
 * Returns true only when `hostname` is an IP literal that is non-public
 * (loopback, private, link-local, multicast, reserved, unspecified, or an IPv6
 * address that embeds an IPv4 destination). Hostnames return false.
 */
export function isBlockedIpLiteral(hostname: string): boolean {
  const host = hostname.trim().replace(/^\[|\]$/g, '').toLowerCase()
  if (host.length === 0) return false
  if (host.includes(':')) {
    const groups = parseIpv6Groups(host)
    return groups !== null && isBlockedIpv6(groups)
  }
  const octets = parseIpv4Octets(host)
  return octets !== null && isBlockedIpv4(octets)
}
