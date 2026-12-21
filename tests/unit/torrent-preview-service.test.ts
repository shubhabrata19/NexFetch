import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PreviewCache } from '@main/download/preview-cache'
import { TorrentPreviewService } from '@main/engines/torrent/torrent-preview-service'
import type { TorrentEngine } from '@main/engines/torrent/torrent-engine'
import type { Logger } from '@main/services/logger'

const directories: string[] = []
const logger = { info: () => undefined } as unknown as Logger
const hashA = 'a'.repeat(40)
const hashB = 'b'.repeat(40)

function createCacheDirectory(): { root: string; cache: string } {
  const root = mkdtempSync(join(tmpdir(), 'nexfetch-torrent-cache-'))
  directories.push(root)
  const cache = join(root, 'torrent-metadata')
  mkdirSync(cache, { recursive: true })
  return { root, cache }
}

function createService(cache: string): TorrentPreviewService {
  return new TorrentPreviewService(
    {} as unknown as TorrentEngine,
    new PreviewCache(),
    cache,
    logger,
  )
}

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
})

describe('torrent metadata cache hygiene', () => {
  it('removes cached metadata for a removed job hash only', async () => {
    const { root, cache } = createCacheDirectory()
    const service = createService(cache)
    const target = join(cache, `${hashA}.torrent`)
    const other = join(cache, `${hashB}.torrent`)
    const outside = join(root, 'outside.txt')
    writeFileSync(target, 'metadata')
    writeFileSync(other, 'metadata')
    writeFileSync(outside, 'keep')

    await service.removeMetadata(hashA.toUpperCase())
    expect(existsSync(target)).toBe(false)
    expect(existsSync(other)).toBe(true)

    await service.removeMetadata('../outside.txt')
    expect(existsSync(outside)).toBe(true)
  })

  it('prunes unreferenced hashes and temporary files while keeping active metadata', async () => {
    const { cache } = createCacheDirectory()
    const service = createService(cache)
    const active = join(cache, `${hashA}.torrent`)
    const orphan = join(cache, `${hashB}.torrent`)
    const incoming = join(cache, 'incoming-123.torrent')
    const sanitized = join(cache, 'sanitized-456.torrent')
    const unrelated = join(cache, 'notes.txt')
    const directoryEntry = join(cache, `${'c'.repeat(40)}.torrent`)
    for (const path of [active, orphan, incoming, sanitized, unrelated]) {
      writeFileSync(path, 'data')
    }
    mkdirSync(directoryEntry)

    await service.pruneMetadata(new Set([hashA]))

    expect(existsSync(active)).toBe(true)
    expect(existsSync(orphan)).toBe(false)
    expect(existsSync(incoming)).toBe(false)
    expect(existsSync(sanitized)).toBe(false)
    expect(existsSync(unrelated)).toBe(true)
    expect(existsSync(directoryEntry)).toBe(true)
  })

  it('treats a missing cache directory as already pruned', async () => {
    const root = mkdtempSync(join(tmpdir(), 'nexfetch-torrent-cache-missing-'))
    directories.push(root)
    const service = createService(join(root, 'missing'))
    await expect(service.pruneMetadata(new Set())).resolves.toBeUndefined()
  })
})
