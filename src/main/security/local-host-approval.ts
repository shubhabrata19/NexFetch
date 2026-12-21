import type { ResolvedAddress } from './network-policy'

export type LocalNetworkRisk = 'metadata' | 'link-local' | 'loopback' | 'private'

export interface LocalApprovalPrompt {
  host: string
  addresses: readonly ResolvedAddress[]
  risk: LocalNetworkRisk
}

export interface LocalHostApproverOptions {
  confirm: (prompt: LocalApprovalPrompt) => Promise<boolean>
  isShuttingDown?: () => boolean
}

const METADATA_ADDRESSES = new Set(['169.254.169.254', 'fd00:ec2::254'])

function normalizeAddress(address: string): string {
  return address
    .trim()
    .replace(/^\[|\]$/g, '')
    .toLowerCase()
}

function unwrapMappedIpv4(address: string): string | null {
  const match = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address)
  return match?.[1] ?? null
}

function firstIpv6Group(address: string): number | null {
  const first = address.split(':', 1)[0] ?? ''
  if (!/^[0-9a-f]{1,4}$/.test(first)) return null
  return Number.parseInt(first, 16)
}

function riskForAddress(address: string): LocalNetworkRisk {
  const normalized = normalizeAddress(address)
  const ipv4 = unwrapMappedIpv4(normalized) ?? normalized
  if (METADATA_ADDRESSES.has(ipv4) || METADATA_ADDRESSES.has(normalized)) return 'metadata'
  if (ipv4.startsWith('169.254.')) return 'link-local'
  if (ipv4.startsWith('127.') || normalized === '::1' || normalized === '0:0:0:0:0:0:0:1') {
    return 'loopback'
  }
  if (normalized.includes(':')) {
    const group = firstIpv6Group(normalized)
    if (group !== null && group >= 0xfe80 && group <= 0xfebf) return 'link-local'
  }
  return 'private'
}

const RISK_ORDER: readonly LocalNetworkRisk[] = ['metadata', 'link-local', 'loopback', 'private']

export function classifyLocalRisk(addresses: readonly ResolvedAddress[]): LocalNetworkRisk {
  let worst: LocalNetworkRisk = 'private'
  for (const entry of addresses) {
    const risk = riskForAddress(entry.address)
    if (RISK_ORDER.indexOf(risk) < RISK_ORDER.indexOf(worst)) worst = risk
  }
  return worst
}

export function approvalKey(host: string, addresses: readonly ResolvedAddress[]): string {
  const entries = [
    ...new Set(addresses.map((entry) => `${entry.family}:${normalizeAddress(entry.address)}`)),
  ].sort()
  return `${host.toLowerCase()}|${entries.join(',')}`
}

/**
 * Session-scoped approval for local/private network targets. Approval is bound
 * to the host and the exact set of resolved addresses, so DNS changes for a
 * previously approved host require a fresh confirmation. Cloud metadata
 * addresses are always denied.
 */
export class LocalHostApprover {
  private readonly approved = new Set<string>()

  constructor(private readonly options: LocalHostApproverOptions) {}

  async authorize(host: string, addresses: readonly ResolvedAddress[]): Promise<boolean> {
    const risk = classifyLocalRisk(addresses)
    if (risk === 'metadata') return false
    if (this.options.isShuttingDown?.()) return false

    const key = approvalKey(host, addresses)
    if (this.approved.has(key)) return true

    const approved = await this.options.confirm({
      host,
      addresses: [...addresses],
      risk,
    })
    if (!approved || this.options.isShuttingDown?.()) return false
    this.approved.add(key)
    return true
  }
}
