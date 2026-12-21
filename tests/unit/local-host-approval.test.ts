import { describe, expect, it, vi } from 'vitest'
import {
  LocalHostApprover,
  approvalKey,
  classifyLocalRisk,
} from '@main/security/local-host-approval'
import type { ResolvedAddress } from '@main/security/network-policy'

const privateAddresses: ResolvedAddress[] = [{ address: '192.168.1.20', family: 4 }]

describe('local network approval', () => {
  it('approves a host once per exact address set regardless of address order', async () => {
    const confirm = vi.fn(async () => true)
    const approver = new LocalHostApprover({ confirm })
    const addresses: ResolvedAddress[] = [
      { address: '192.168.1.20', family: 4 },
      { address: '10.0.0.5', family: 4 },
    ]

    await expect(approver.authorize('printer.test:631', addresses)).resolves.toBe(true)
    await expect(approver.authorize('printer.test:631', [...addresses].reverse())).resolves.toBe(
      true,
    )
    expect(confirm).toHaveBeenCalledTimes(1)
    expect(confirm).toHaveBeenCalledWith({
      host: 'printer.test:631',
      addresses,
      risk: 'private',
    })
  })

  it('prompts again when the same host resolves to different addresses', async () => {
    const confirm = vi.fn(async () => true)
    const approver = new LocalHostApprover({ confirm })

    await expect(approver.authorize('files.test:8080', privateAddresses)).resolves.toBe(true)
    await expect(
      approver.authorize('files.test:8080', [{ address: '192.168.1.99', family: 4 }]),
    ).resolves.toBe(true)
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(approvalKey('files.test:8080', privateAddresses)).not.toBe(
      approvalKey('files.test:8080', [{ address: '192.168.1.99', family: 4 }]),
    )
  })

  it('does not cache denials', async () => {
    const confirm = vi.fn(async () => false)
    const approver = new LocalHostApprover({ confirm })

    await expect(approver.authorize('router.test', privateAddresses)).resolves.toBe(false)
    await expect(approver.authorize('router.test', privateAddresses)).resolves.toBe(false)
    expect(confirm).toHaveBeenCalledTimes(2)
  })

  it('always denies cloud metadata addresses without prompting', async () => {
    const confirm = vi.fn(async () => true)
    const approver = new LocalHostApprover({ confirm })

    await expect(
      approver.authorize('metadata.test', [{ address: '169.254.169.254', family: 4 }]),
    ).resolves.toBe(false)
    await expect(
      approver.authorize('metadata.test', [{ address: 'fd00:ec2::254', family: 6 }]),
    ).resolves.toBe(false)
    expect(confirm).not.toHaveBeenCalled()
  })

  it('classifies risk from the most sensitive resolved address', () => {
    expect(classifyLocalRisk([{ address: '169.254.169.254', family: 4 }])).toBe('metadata')
    expect(
      classifyLocalRisk([
        { address: '192.168.1.2', family: 4 },
        { address: '169.254.10.1', family: 4 },
      ]),
    ).toBe('link-local')
    expect(classifyLocalRisk([{ address: 'fe80::1', family: 6 }])).toBe('link-local')
    expect(classifyLocalRisk([{ address: '127.0.0.1', family: 4 }])).toBe('loopback')
    expect(classifyLocalRisk([{ address: '10.0.0.2', family: 4 }])).toBe('private')
  })

  it('does not prompt during shutdown', async () => {
    const confirm = vi.fn(async () => true)
    const approver = new LocalHostApprover({ confirm, isShuttingDown: () => true })

    await expect(approver.authorize('printer.test', privateAddresses)).resolves.toBe(false)
    expect(confirm).not.toHaveBeenCalled()
  })
})
