import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path'

export interface TorrentSaveLayout {
  /** Directory libtorrent writes into (passed as savePath). */
  saveRoot: string
  /** Top-level folder embedded in multi-file torrent paths, if known. */
  rootFolder: string | null
  /** Directory presented as the job's output. */
  outputDirectory: string
}

function comparisonKey(value: string): string {
  const resolved = resolve(value)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

export function isWithinDirectory(root: string, candidate: string): boolean {
  const rel = relative(comparisonKey(root), comparisonKey(candidate))
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))
}

function sameSegment(first: string, second: string): boolean {
  return process.platform === 'win32'
    ? first.toLowerCase() === second.toLowerCase()
    : first === second
}

export function torrentRootFolder(files: ReadonlyArray<{ path: string }>): string | null {
  if (files.length <= 1) return null
  let shared: string | null = null
  for (const file of files) {
    const root = file.path.replace(/\\/g, '/').split('/')[0]
    if (!root || root.length === 0) return null
    if (shared === null) {
      shared = root
    } else if (!sameSegment(shared, root)) {
      // Mixed roots must never trigger the parent-directory layout branch.
      return null
    }
  }
  return shared
}

/**
 * Keeps the established on-disk layout for normal multi-file torrents
 * (`<parent>/<rootFolder>/...`, where destination is `<parent>/<rootFolder>`)
 * while guaranteeing that mismatched destinations stay confined inside the
 * selected folder instead of writing into its parent.
 */
export function resolveTorrentSaveLayout(
  destination: string,
  files: ReadonlyArray<{ path: string }>,
): TorrentSaveLayout {
  const resolvedDestination = resolve(destination)
  const rootFolder = torrentRootFolder(files)
  if (files.length <= 1) {
    return {
      saveRoot: resolvedDestination,
      rootFolder: null,
      outputDirectory: resolvedDestination,
    }
  }

  if (rootFolder !== null && sameSegment(basename(resolvedDestination), rootFolder)) {
    const saveRoot = dirname(resolvedDestination)
    return {
      saveRoot,
      rootFolder,
      outputDirectory: resolve(join(saveRoot, rootFolder)),
    }
  }

  return {
    saveRoot: resolvedDestination,
    rootFolder,
    outputDirectory: rootFolder
      ? resolve(join(resolvedDestination, rootFolder))
      : resolvedDestination,
  }
}
