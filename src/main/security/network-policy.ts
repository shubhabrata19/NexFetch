import { lookup as dnsLookup } from 'node:dns/promises'
import { BlockList, isIP } from 'node:net'
import { Agent } from 'undici'
import { DomainError } from '@shared/domain/errors'
import type { UrlConnectionPin } from '@shared/domain/engine'

export type AddressFamily = 4 | 6

export interface ResolvedAddress {
  address: string
  family: AddressFamily
}

export type HostResolver = (hostname: string) => Promise<ResolvedAddress[]>

/**
 * Asked to approve access to a host that resolves (or is) a loopback, private,
 * link-local, or otherwise non-public address. Returning false must block the
 * request.
 */
export type LocalHostAuthorizer = (
  host: string,
  addresses: readonly ResolvedAddress[],
) => Promise<boolean>

export interface NetworkAccessGuardOptions {
  resolve?: HostResolver
  authorizeLocal?: LocalHostAuthorizer
  isBlockedAddress?: (address: string) => boolean
}

const V4_BLOCKED: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
]

// IPv4-mapped IPv6 (::ffff:0:0/96) is handled separately by unwrapping to IPv4
// before consulting the block lists. Node's BlockList shares storage between
// families, so adding the mapped range there would also block public IPv4.
const V6_BLOCKED: ReadonlyArray<readonly [string, number]> = [
  ['::', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001::', 23],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['fec0::', 10],
  ['ff00::', 8],
]

function buildBlockList(entries: ReadonlyArray<readonly [string, number]>, type: 'ipv4' | 'ipv6'): BlockList {
  const list = new BlockList()
  for (const [network, prefix] of entries) {
    list.addSubnet(network, prefix, type)
  }
  return list
}

const V4_BLOCK_LIST = buildBlockList(V4_BLOCKED, 'ipv4')
const V6_BLOCK_LIST = buildBlockList(V6_BLOCKED, 'ipv6')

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

/**
 * Parses an IPv6 literal into eight 16-bit groups. Supports `::` compression
 * and an embedded dotted IPv4 tail. Returns null for invalid input.
 */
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
    const tokens = part.split(':')
    const groups: number[] = []
    for (const token of tokens) {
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

function extractMappedIpv4(groups: readonly number[]): string | null {
  if (groups.length !== 8) return null
  for (let index = 0; index < 5; index += 1) {
    if (groups[index] !== 0) return null
  }
  if (groups[5] !== 0xffff) return null
  const high = groups[6] ?? 0
  const low = groups[7] ?? 0
  return `${high >> 8}.${high & 0xff}.${low >> 8}.${low & 0xff}`
}

/**
 * Returns true for loopback, private, link-local, CGNAT, multicast, reserved,
 * unspecified, IPv4-mapped non-public, and IPv6 transition addresses.
 * Unparseable input is treated as blocked.
 */
export function isBlockedAddress(address: string): boolean {
  const trimmed = address.trim().replace(/^\[|\]$/g, '')
  const family = isIP(trimmed)
  if (family === 4) return V4_BLOCK_LIST.check(trimmed, 'ipv4')
  if (family !== 6) return true

  const groups = parseIpv6Groups(trimmed)
  if (!groups) return true
  const mapped = extractMappedIpv4(groups)
  if (mapped !== null) return V4_BLOCK_LIST.check(mapped, 'ipv4')
  // IPv4-compatible IPv6 (::/96) is deprecated and unsafe.
  if (groups.slice(0, 6).every((value) => value === 0)) return true
  return V6_BLOCK_LIST.check(trimmed, 'ipv6')
}

function normalizeHostname(url: URL): string {
  return url.hostname.replace(/^\[|\]$/g, '').toLowerCase()
}

const defaultResolver: HostResolver = async (hostname) => {
  const results = await dnsLookup(hostname, { all: true, verbatim: true })
  return results
    .filter((entry) => entry.family === 4 || entry.family === 6)
    .map((entry) => ({ address: entry.address, family: entry.family as AddressFamily }))
}

function createPinnedLookup(addresses: readonly ResolvedAddress[]) {
  return (
    _hostname: string,
    options: { all?: boolean; family?: number | string } | undefined,
    callback: (
      error: NodeJS.ErrnoException | null,
      address?: string | Array<{ address: string; family: number }>,
      family?: number,
    ) => void,
  ): void => {
    const requestedFamily = typeof options?.family === 'number' ? options.family : 0
    const matching =
      requestedFamily === 4 || requestedFamily === 6
        ? addresses.filter((entry) => entry.family === requestedFamily)
        : addresses
    const candidates = matching.length > 0 ? matching : addresses
    const first = candidates[0]
    if (!first) {
      callback(new Error('No approved address is available for this host.'))
      return
    }
    if (options?.all === true) {
      callback(
        null,
        candidates.map((entry) => ({ address: entry.address, family: entry.family })),
      )
      return
    }
    callback(null, first.address, first.family)
  }
}

function createPinnedConnection(addresses: readonly ResolvedAddress[]): UrlConnectionPin {
  const agent = new Agent({
    connect: {
      lookup: createPinnedLookup(addresses) as never,
    },
  })
  let released = false
  return {
    dispatcher: agent,
    release: async () => {
      if (released) return
      released = true
      try {
        await agent.close()
      } catch {
        try {
          await agent.destroy()
        } catch {
          // The dispatcher is unusable either way.
        }
      }
    },
  }
}

/**
 * Resolves and validates every HTTP destination before it is contacted, then
 * returns a connection pin whose lookup can only produce the addresses that
 * were validated (closing the DNS-rebinding window). Non-public destinations
 * require explicit approval through `authorizeLocal`.
 */
export class NetworkAccessGuard {
  private readonly resolve: HostResolver
  private readonly authorizeLocal: LocalHostAuthorizer | undefined
  private readonly isBlocked: (address: string) => boolean

  constructor(options: NetworkAccessGuardOptions = {}) {
    this.resolve = options.resolve ?? defaultResolver
    this.authorizeLocal = options.authorizeLocal
    this.isBlocked = options.isBlockedAddress ?? isBlockedAddress
  }

  async authorize(url: URL): Promise<UrlConnectionPin> {
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new DomainError('UNSUPPORTED_SOURCE', 'Only HTTP and HTTPS links are supported.')
    }
    const hostname = normalizeHostname(url)
    if (hostname.length === 0) {
      throw new DomainError('INVALID_URL', 'The link does not contain a valid host.')
    }

    let addresses: ResolvedAddress[]
    const literalFamily = isIP(hostname)
    if (literalFamily === 4 || literalFamily === 6) {
      addresses = [{ address: hostname, family: literalFamily }]
    } else {
      try {
        addresses = await this.resolve(hostname)
      } catch {
        throw new DomainError(
          'NETWORK_ERROR',
          'The server could not be reached. Check the link and your connection.',
          true,
        )
      }
    }
    if (addresses.length === 0) {
      throw new DomainError(
        'NETWORK_ERROR',
        'The server could not be reached. Check the link and your connection.',
        true,
      )
    }

    const blocked = addresses.some((entry) => this.isBlocked(entry.address))
    if (blocked) {
      const host = url.host.toLowerCase()
      const approved = this.authorizeLocal ? await this.authorizeLocal(host, addresses) : false
      if (!approved) {
        throw new DomainError(
          'PERMISSION_DENIED',
          'NexFetch blocked a link to a local or private network address.',
        )
      }
    }

    return createPinnedConnection(addresses)
  }
}
