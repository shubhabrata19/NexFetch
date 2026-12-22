import { describe, expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, sep } from 'node:path'
import { PathApprovalPolicy, isDevicePath } from '@main/security/path-approval'

function withTempRoot<T>(run: (root: string) => T): T {
  const root = mkdtempSync(join(tmpdir(), 'nexfetch-paths-'))
  try {
    return run(root)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

describe('path approval policy', () => {
  it('allows the exact seeded directory and paths inside it', () => {
    withTempRoot((root) => {
      const downloads = join(root, 'Downloads')
      const policy = new PathApprovalPolicy()
      policy.addApprovedDirectory(downloads)

      expect(policy.isDirectoryApproved(downloads)).toBe(true)
      expect(policy.isDirectoryApproved(resolve(downloads))).toBe(true)
      expect(policy.isDestinationAllowed(downloads)).toBe(true)
      expect(policy.isDestinationAllowed(join(downloads, 'torrent', 'folder'))).toBe(true)
    })
  })

  it('rejects arbitrary, sibling-prefix, traversal, and relative destinations', () => {
    withTempRoot((root) => {
      const downloads = join(root, 'Downloads')
      const sibling = join(root, 'Downloads-evil')
      const policy = new PathApprovalPolicy()
      policy.addApprovedDirectory(downloads)

      expect(policy.isDestinationAllowed(sibling)).toBe(false)
      expect(policy.isDestinationAllowed(join(downloads, '..', 'outside'))).toBe(false)
      expect(policy.isDestinationAllowed('relative/path')).toBe(false)
      expect(policy.isDestinationAllowed(`\\\\attacker\\share\\drop`)).toBe(false)
      expect(policy.isDestinationAllowed(resolve('/'))).toBe(false)
    })
  })

  it('only approves settings folders that came from the dialog', () => {
    withTempRoot((root) => {
      const chosen = join(root, 'Chosen')
      const other = join(root, 'Other')
      const policy = new PathApprovalPolicy()
      policy.addApprovedDirectory(join(root, 'Downloads'))

      expect(policy.isDirectoryApproved(chosen)).toBe(false)
      const approved = policy.approveDirectoryFromDialog(chosen)
      expect(approved).toBe(resolve(chosen))
      expect(policy.isDirectoryApproved(approved)).toBe(true)
      expect(policy.isDirectoryApproved(join(chosen, 'nested'))).toBe(false)
      expect(policy.isDirectoryApproved(other)).toBe(false)
    })
  })

  it('rejects device paths and accepts them only as explicit dialog choices', () => {
    const devicePath = '\\\\?\\C:\\Windows\\System32'
    expect(isDevicePath(devicePath)).toBe(true)
    const policy = new PathApprovalPolicy()
    policy.addApprovedDirectory(devicePath)
    expect(policy.isDestinationAllowed(devicePath)).toBe(false)
  })

  it('treats Windows paths case-insensitively and POSIX paths case-sensitively', () => {
    const base = sep === '\\' ? 'C:\\Users\\Test' : '/home/test'
    const child = sep === '\\' ? 'c:\\users\\test\\Downloads' : '/home/test/Downloads'
    const upper = sep === '\\' ? 'C:\\USERS\\TEST\\DOWNLOADS' : '/home/test/downloads'
    const policy = new PathApprovalPolicy()
    policy.addApprovedDirectory(join(base, 'Downloads'))

    expect(policy.isDestinationAllowed(sep === '\\' ? upper : child)).toBe(true)
    if (sep !== '\\') expect(policy.isDestinationAllowed(upper)).toBe(false)
  })

  it('tracks dialog-approved torrent files and bounds the approval list', () => {
    withTempRoot((root) => {
      const policy = new PathApprovalPolicy({ maxTorrentFiles: 2 })
      const first = join(root, 'first.torrent')
      const second = join(root, 'second.torrent')
      const third = join(root, 'third.torrent')

      expect(policy.isTorrentFileApproved(first)).toBe(false)
      policy.approveTorrentFileFromDialog(first)
      expect(policy.isTorrentFileApproved(first)).toBe(true)
      expect(policy.isTorrentFileApproved(join(root, 'unapproved.torrent'))).toBe(false)

      policy.approveTorrentFileFromDialog(second)
      policy.approveTorrentFileFromDialog(third)
      expect(policy.isTorrentFileApproved(first)).toBe(false)
      expect(policy.isTorrentFileApproved(second)).toBe(true)
      expect(policy.isTorrentFileApproved(third)).toBe(true)
    })
  })
})
