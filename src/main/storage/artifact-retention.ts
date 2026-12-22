import { lstatSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'

const DEFAULT_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000

export interface ArtifactRetentionOptions {
  directory: string
  baseFileNames: readonly string[]
  maxAgeMs?: number
  keepNewest?: number
  now?: number
}

export interface ArtifactRetentionResult {
  removed: number
}

type ArtifactKind = 'corrupt' | 'migrated' | 'backup'

function artifactKind(rest: string): ArtifactKind | null {
  if (/^corrupt-\d+$/.test(rest)) return 'corrupt'
  if (/^migrated-\d+$/.test(rest)) return 'migrated'
  if (/^backup-v\d+-\d+$/.test(rest)) return 'backup'
  return null
}

/**
 * Bounds the disk/privacy lifetime of migration and corruption artifacts while
 * keeping the newest copy of each kind for diagnostics. Only regular files
 * matching a known artifact suffix are ever removed.
 */
export function pruneRetainedArtifacts(options: ArtifactRetentionOptions): ArtifactRetentionResult {
  const maxAgeMs = options.maxAgeMs ?? DEFAULT_MAX_AGE_MS
  const keepNewest = Math.max(0, options.keepNewest ?? 1)
  const now = options.now ?? Date.now()
  let removed = 0

  let entries: string[]
  try {
    entries = readdirSync(options.directory)
  } catch {
    return { removed }
  }

  const groups = new Map<string, Array<{ path: string; mtimeMs: number }>>()
  for (const base of options.baseFileNames) {
    const prefix = `${base}.`
    for (const entry of entries) {
      if (!entry.startsWith(prefix)) continue
      const kind = artifactKind(entry.slice(prefix.length))
      if (!kind) continue
      const path = join(options.directory, entry)
      try {
        const info = lstatSync(path)
        if (!info.isFile()) continue
        const key = `${base}:${kind}`
        const group = groups.get(key) ?? []
        group.push({ path, mtimeMs: info.mtimeMs })
        groups.set(key, group)
      } catch {
        // Ignore entries that disappear during the scan.
      }
    }
  }

  for (const group of groups.values()) {
    group.sort((first, second) => second.mtimeMs - first.mtimeMs)
    for (let index = keepNewest; index < group.length; index += 1) {
      const artifact = group[index]
      if (!artifact) continue
      if (now - artifact.mtimeMs <= maxAgeMs) continue
      try {
        rmSync(artifact.path, { force: true })
        removed += 1
      } catch {
        // Best-effort pruning; never fail startup over an old artifact.
      }
    }
  }

  return { removed }
}
