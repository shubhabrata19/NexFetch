import { copyFile, lstat, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DomainError } from '@shared/domain/errors'
import type { EnginePreviewData } from '@shared/domain/engine'
import type { TorrentPreview, TorrentPreviewEnvelope } from '@shared/domain/torrent'
import type { PreviewCache } from '../../download/preview-cache'
import type { Logger } from '../../services/logger'
import { ensurePrivateDirectory, restrictFilePermissions } from '../../services/private-fs'
import { torrentEnginePreview } from './torrent-engine'
import type { TorrentEngine, TorrentPreviewData } from './torrent-engine'

const MAX_TORRENT_BYTES = 10 * 1024 * 1024
const INFO_HASH_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i
const CACHED_METADATA_PATTERN = /^((?:[0-9a-f]{40}|[0-9a-f]{64}))\.torrent$/i

function isTorrentFilename(name: string): boolean {
  return /\.torrent$/i.test(name)
}

export class TorrentPreviewService {
  constructor(
    private readonly engine: TorrentEngine,
    private readonly cache: PreviewCache,
    private readonly cacheDirectory: string,
    private readonly logger: Logger,
  ) {}

  async previewFile(path: string, signal: AbortSignal): Promise<TorrentPreviewEnvelope> {
    if (!isTorrentFilename(path)) {
      throw new DomainError('TORRENT_INVALID', 'Choose a .torrent file.')
    }
    try {
      const info = await stat(path)
      if (!info.isFile() || info.size <= 0 || info.size > MAX_TORRENT_BYTES) {
        throw new DomainError('TORRENT_INVALID', 'The torrent file is empty or too large.')
      }
    } catch (error) {
      if (error instanceof DomainError) throw error
      throw new DomainError('TORRENT_INVALID', 'The torrent file could not be read.')
    }

    if (signal.aborted) throw new DomainError('CANCELLED', 'Torrent preview cancelled.')
    ensurePrivateDirectory(this.cacheDirectory)
    const sanitizedPath = join(this.cacheDirectory, `incoming-${randomUUID()}.torrent`)
    try {
      const preview = await this.engine.inspectFile(path, sanitizedPath)
      restrictFilePermissions(sanitizedPath)
      return await this.storePreview(preview, sanitizedPath, signal)
    } finally {
      await rm(sanitizedPath, { force: true }).catch(() => undefined)
    }
  }

  async previewBytes(
    name: string,
    dataBase64: string,
    signal: AbortSignal,
  ): Promise<TorrentPreviewEnvelope> {
    if (!isTorrentFilename(name)) {
      throw new DomainError('TORRENT_INVALID', 'Choose a .torrent file.')
    }
    let data: Buffer
    try {
      data = Buffer.from(dataBase64, 'base64')
    } catch {
      throw new DomainError('TORRENT_INVALID', 'The torrent file data is invalid.')
    }
    if (data.length <= 0 || data.length > MAX_TORRENT_BYTES) {
      throw new DomainError('TORRENT_INVALID', 'The torrent file is empty or too large.')
    }

    ensurePrivateDirectory(this.cacheDirectory)
    const temporaryPath = join(this.cacheDirectory, `incoming-${randomUUID()}.torrent`)
    const sanitizedPath = join(this.cacheDirectory, `sanitized-${randomUUID()}.torrent`)
    try {
      await writeFile(temporaryPath, data, { flag: 'wx', mode: 0o600 })
      if (signal.aborted) throw new DomainError('CANCELLED', 'Torrent preview cancelled.')
      const preview = await this.engine.inspectFile(temporaryPath, sanitizedPath)
      restrictFilePermissions(sanitizedPath)
      return await this.storePreview(preview, sanitizedPath, signal)
    } finally {
      await rm(temporaryPath, { force: true }).catch(() => undefined)
      await rm(sanitizedPath, { force: true }).catch(() => undefined)
    }
  }

  async resolveInfoHashMetadata(
    infoHash: string,
    hashVersion: 1 | 2,
    signal: AbortSignal,
    onProgress?: (progress: {
      requestId: string
      dhtNodes: number | null
      peers: number | null
      elapsedMs: number
      message: string
    }) => void,
    options?: { trackers?: string[]; sourceKind?: 'infohash' | 'magnet' },
  ): Promise<{ preview: TorrentPreview; metadataPath: string }> {
    ensurePrivateDirectory(this.cacheDirectory)
    const metadataPath = join(this.cacheDirectory, `${infoHash}.torrent`)
    const result = await this.engine.resolveInfoHash(
      infoHash,
      hashVersion,
      metadataPath,
      signal,
      onProgress,
      options,
    )
    restrictFilePermissions(result.metadataPath)
    return result
  }

  /** Removes cached metadata once no job references the torrent anymore. */
  async removeMetadata(infoHash: string): Promise<void> {
    const normalized = infoHash.trim().toLowerCase()
    if (!INFO_HASH_PATTERN.test(normalized)) return
    await rm(join(this.cacheDirectory, `${normalized}.torrent`), { force: true })
  }

  /**
   * Startup cleanup: deletes cached metadata not referenced by any persisted
   * job, plus temporary files left behind by an interrupted preview.
   */
  async pruneMetadata(activeInfoHashes: ReadonlySet<string>): Promise<void> {
    const active = new Set([...activeInfoHashes].map((value) => value.trim().toLowerCase()))
    let entries: string[]
    try {
      entries = await readdir(this.cacheDirectory)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
      throw error
    }

    for (const entry of entries) {
      const isTemporary = entry.startsWith('incoming-') || entry.startsWith('sanitized-')
      const match = CACHED_METADATA_PATTERN.exec(entry)
      const infoHash = match?.[1]?.toLowerCase()
      if (!isTemporary && (!infoHash || active.has(infoHash))) continue

      const target = join(this.cacheDirectory, entry)
      try {
        const info = await lstat(target)
        if (!info.isFile()) continue
        await rm(target, { force: true })
      } catch {
        // Best-effort startup cleanup.
      }
    }
  }

  private async storePreview(
    preview: TorrentPreview,
    metadataSource: string,
    signal: AbortSignal,
  ): Promise<TorrentPreviewEnvelope> {
    if (signal.aborted) throw new DomainError('CANCELLED', 'Torrent preview cancelled.')
    ensurePrivateDirectory(this.cacheDirectory)
    const metadataPath = join(this.cacheDirectory, `${preview.infoHash}.torrent`)
    if (metadataSource !== metadataPath) {
      await copyFile(metadataSource, metadataPath)
    }
    restrictFilePermissions(metadataPath)

    const enginePreview = torrentEnginePreview(preview, metadataPath)

    this.logger.info('torrent_preview_ready', {
      infoHash: preview.infoHash.slice(0, 12),
      fileCount: preview.fileCount,
      sourceKind: preview.sourceKind,
    })
    return this.toEnvelope(enginePreview)
  }

  private toEnvelope(data: EnginePreviewData): TorrentPreviewEnvelope {
    const token = this.cache.put(data)
    const preview = data.data as TorrentPreviewData
    const { metadataPath: _metadataPath, ...safe } = preview
    void _metadataPath
    return {
      ...safe,
      engineId: 'torrent',
      previewToken: token.token,
      expiresAt: token.expiresAt,
    }
  }
}
