import { chmodSync, existsSync, mkdirSync } from 'node:fs'

const isPosix = process.platform !== 'win32'

/** Creates an application-owned directory with owner-only permissions on POSIX. */
export function ensurePrivateDirectory(path: string): void {
  mkdirSync(path, { recursive: true, mode: 0o700 })
  if (!isPosix) return
  try {
    chmodSync(path, 0o700)
  } catch {
    // Best effort: some filesystems do not support chmod.
  }
}

/** Restricts an application-owned file to the current user on POSIX. */
export function restrictFilePermissions(path: string): void {
  if (!isPosix) return
  try {
    if (existsSync(path)) chmodSync(path, 0o600)
  } catch {
    // Best effort: some filesystems do not support chmod.
  }
}
