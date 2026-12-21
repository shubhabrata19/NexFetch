import { isAbsolute, relative, resolve } from 'node:path'

function hasNullByte(value: string): boolean {
  return value.includes('\0')
}

/** Windows device namespaces (\\?\ and \\.\) bypass normal path parsing. */
export function isDevicePath(value: string): boolean {
  return value.startsWith('\\\\?\\') || value.startsWith('\\\\.\\')
}

function isNormalizedInside(rootKey: string, candidateKey: string): boolean {
  const rel = relative(rootKey, candidateKey)
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

/**
 * Tracks the directories and .torrent files the user explicitly approved
 * through native dialogs (plus persisted destinations that were approved in an
 * earlier session). The renderer may only reference paths inside this set, so
 * a compromised renderer cannot direct downloads into arbitrary locations or
 * probe arbitrary files.
 */
export class PathApprovalPolicy {
  private readonly approvedDirectories = new Set<string>()
  private readonly approvedTorrentFiles = new Set<string>()
  private readonly platform: NodeJS.Platform
  private readonly maxTorrentFiles: number

  constructor(options: { platform?: NodeJS.Platform; maxTorrentFiles?: number } = {}) {
    this.platform = options.platform ?? process.platform
    this.maxTorrentFiles = options.maxTorrentFiles ?? 20
  }

  private key(value: string): string {
    const resolved = resolve(value)
    return this.platform === 'win32' ? resolved.toLowerCase() : resolved
  }

  private canStore(value: string): boolean {
    return (
      value.length > 0 && isAbsolute(value) && !hasNullByte(value) && !isDevicePath(value)
    )
  }

  /** Seeds the policy with a trusted directory (current settings or saved jobs). */
  addApprovedDirectory(directory: string): void {
    if (!this.canStore(directory)) return
    this.approvedDirectories.add(this.key(directory))
  }

  /** Records a directory returned by the native folder picker. */
  approveDirectoryFromDialog(directory: string): string {
    const resolved = resolve(directory)
    this.approvedDirectories.add(this.key(resolved))
    return resolved
  }

  /** Settings may only switch to a directory the user picked in the dialog. */
  isDirectoryApproved(directory: string): boolean {
    if (!this.canStore(directory)) return false
    return this.approvedDirectories.has(this.key(directory))
  }

  /** Job destinations must resolve inside an approved directory. */
  isDestinationAllowed(destination: string): boolean {
    if (!this.canStore(destination)) return false
    const candidateKey = this.key(destination)
    for (const rootKey of this.approvedDirectories) {
      if (isNormalizedInside(rootKey, candidateKey)) return true
    }
    return false
  }

  /** Records a .torrent path returned by the native file picker. */
  approveTorrentFileFromDialog(filePath: string): string {
    const resolved = resolve(filePath)
    const key = this.key(resolved)
    this.approvedTorrentFiles.delete(key)
    this.approvedTorrentFiles.add(key)
    while (this.approvedTorrentFiles.size > this.maxTorrentFiles) {
      const oldest = this.approvedTorrentFiles.values().next().value
      if (typeof oldest !== 'string') break
      this.approvedTorrentFiles.delete(oldest)
    }
    return resolved
  }

  isTorrentFileApproved(filePath: string): boolean {
    if (!this.canStore(filePath)) return false
    return this.approvedTorrentFiles.has(this.key(filePath))
  }
}
