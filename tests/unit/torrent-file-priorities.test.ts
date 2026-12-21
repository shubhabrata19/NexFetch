import { describe, expect, it } from 'vitest'
import type { DownloadJob } from '@shared/domain/job'
import type { EngineRunContext, EngineSelection } from '@shared/domain/engine'
import type {
  TorrentFilePriority,
  TorrentJobDetails,
  TorrentResolvedSelection,
} from '@shared/domain/torrent'
import { TORRENT_FILE_PRIORITY } from '@shared/domain/torrent'
import { TorrentEngine, torrentEnginePreview } from '@main/engines/torrent/torrent-engine'
import type { TorrentHelperClient } from '@main/engines/torrent/helper-client'
import type { HelperTorrentStatus } from '@main/engines/torrent/helper-types'
import type { Logger } from '@main/services/logger'
import type { SettingsService } from '@main/services/settings-service'

const INFO_HASH = '08ada5a7a6183aae1e09d831df6748d566095a10'

const logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
} as unknown as Logger

function detailsFor(...paths: string[]): TorrentJobDetails {
  return {
    engineId: 'torrent',
    infoHash: INFO_HASH,
    hashVersion: 1,
    isPrivate: false,
    files: paths.map((path, index) => ({
      index,
      path,
      name: path.split('/').pop() ?? path,
      sizeBytes: 10,
      selected: true,
      priority: TORRENT_FILE_PRIORITY.normal,
      executable: false,
      downloadedBytes: null,
    })),
    trackers: [],
    peers: [],
    seedsConnected: null,
    seedsAvailable: null,
    peersConnected: null,
    peersAvailable: null,
    downloadRateBytesPerSecond: null,
    uploadRateBytesPerSecond: null,
    uploadedBytes: null,
    ratio: null,
    downloadLimitBytesPerSecond: null,
    uploadLimitBytesPerSecond: null,
    maxConnections: null,
    seedAfterComplete: false,
    discovery: {
      dht: true,
      pex: true,
      lsd: true,
      natMapping: false,
      natStatus: null,
      listenPort: null,
      incomingConnections: false,
      dhtNodes: null,
      webSeeds: 'disabled',
    },
  }
}

function selectionFor(
  details: TorrentJobDetails,
  priorities: TorrentFilePriority[],
): EngineSelection {
  const fileIndices = priorities.flatMap((priority, index) => (priority > 0 ? [index] : []))
  const data: TorrentResolvedSelection = {
    metadataPath: 'C:/metadata.torrent',
    infoHash: INFO_HASH,
    hashVersion: 1,
    title: 'Sintel',
    isPrivate: false,
    fileCount: details.files.length,
    fileIndices,
    filePriorities: priorities,
    downloadLimitBytesPerSecond: null,
    uploadLimitBytesPerSecond: null,
    maxConnections: null,
    seedAfterComplete: false,
  }
  return {
    engineId: 'torrent',
    data,
    requiredDependencies: [],
    filenameBase: 'sintel',
    details,
    verification: null,
  }
}

function legacySelection(details: TorrentJobDetails): EngineSelection {
  const selection = selectionFor(details, [4, 0])
  const { filePriorities: _filePriorities, ...legacy } = selection.data as TorrentResolvedSelection
  void _filePriorities
  return { ...selection, data: legacy as TorrentResolvedSelection }
}

function jobFor(id = 'job-1', details?: TorrentJobDetails): DownloadJob {
  return {
    id,
    details,
    destination: 'C:/downloads/Sintel',
  } as DownloadJob
}

function statusFor(): HelperTorrentStatus {
  return {
    id: INFO_HASH,
    title: 'Sintel',
    state: 'downloading',
    progress: 0,
    downloadedBytes: 0,
    totalBytes: 20,
    downloadRateBytesPerSecond: 0,
    uploadRateBytesPerSecond: 0,
    etaSeconds: null,
    uploadedBytes: 0,
    ratio: null,
    seedsConnected: 0,
    seedsAvailable: 0,
    peersConnected: 0,
    peersAvailable: 0,
    isPrivate: false,
    infoHash: INFO_HASH,
    hashVersion: 1,
    files: [],
    trackers: [],
    peers: [],
    downloadLimitBytesPerSecond: null,
    uploadLimitBytesPerSecond: null,
    maxConnections: null,
    seedAfterComplete: false,
    discovery: {
      dht: true,
      pex: true,
      lsd: true,
      natMapping: false,
      natStatus: null,
      listenPort: null,
      incomingConnections: false,
      dhtNodes: null,
      webSeeds: 'disabled',
    },
    error: null,
  }
}

function createEngine(helper: Partial<TorrentHelperClient> = {}): TorrentEngine {
  return new TorrentEngine(helper as TorrentHelperClient, {} as SettingsService, logger)
}

describe('torrent file priorities', () => {
  it('updates details and selection without touching an inactive helper', async () => {
    const details = detailsFor('Sintel/a.mkv', 'Sintel/b.mkv', 'Sintel/c.mkv')
    const engine = createEngine({
      setFilePriorities: async () => {
        throw new Error('The helper must not be called without an active runtime.')
      },
    })

    const updated = await engine.setFilePriorities(
      jobFor(),
      selectionFor(details, [4, 0, 0]),
      [0, 7, 4],
    )

    const data = updated.data as TorrentResolvedSelection
    expect(data.filePriorities).toEqual([0, 7, 4])
    expect(data.fileIndices).toEqual([1, 2])
    if (updated.details?.engineId === 'torrent') {
      expect(updated.details.files.map((file) => file.selected)).toEqual([false, true, true])
      expect(updated.details.files.map((file) => file.priority)).toEqual([0, 7, 4])
    }
  })

  it('rejects an all-skip or mis-sized priority list', async () => {
    const details = detailsFor('Sintel/a.mkv', 'Sintel/b.mkv')
    const engine = createEngine()

    await expect(
      engine.setFilePriorities(jobFor(), selectionFor(details, [4, 4]), [0, 0]),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
    await expect(
      engine.setFilePriorities(jobFor(), selectionFor(details, [4, 4]), [4]),
    ).rejects.toMatchObject({ code: 'INVALID_REQUEST' })
  })

  it('normalizes unexpected priority values to normal', async () => {
    const details = detailsFor('Sintel/a.mkv', 'Sintel/b.mkv')
    const engine = createEngine()

    const updated = await engine.setFilePriorities(jobFor(), selectionFor(details, [4, 0]), [
      2, 2,
    ] as unknown as TorrentFilePriority[])

    expect((updated.data as TorrentResolvedSelection).filePriorities).toEqual([4, 4])
  })

  it('keeps the live job details when updating priorities', async () => {
    const details = detailsFor('Sintel/a.mkv', 'Sintel/b.mkv')
    const liveDetails: TorrentJobDetails = {
      ...details,
      peersAvailable: 12,
      files: details.files.map((file, index) => ({
        ...file,
        downloadedBytes: index === 0 ? 5 : 0,
      })),
    }
    const engine = createEngine()

    const updated = await engine.setFilePriorities(
      jobFor('job-1', liveDetails),
      selectionFor(details, [4, 0]),
      [0, 4],
    )

    if (updated.details?.engineId === 'torrent') {
      expect(updated.details.peersAvailable).toBe(12)
      expect(updated.details.files.map((file) => file.downloadedBytes)).toEqual([5, 0])
    }
  })

  it('pushes the new priorities to a live helper', async () => {
    const calls: Array<{ infoHash: string; filePriorities: number[] }> = []
    const engine = createEngine({
      setFilePriorities: async (infoHash, filePriorities) => {
        calls.push({ infoHash, filePriorities })
        return statusFor()
      },
    })
    const internals = engine as unknown as { active: Map<string, unknown> }
    internals.active.set('job-1', {
      infoHash: INFO_HASH,
      listener: () => undefined,
      lastStatus: null,
    })

    const details = detailsFor('Sintel/a.mkv', 'Sintel/b.mkv')
    await engine.setFilePriorities(jobFor(), selectionFor(details, [4, 0]), [1, 7])

    expect(calls).toEqual([{ infoHash: INFO_HASH, filePriorities: [1, 7] }])
  })

  it('requires the integrity-checked torrent helper for new selections', () => {
    const details = detailsFor('Sintel/a.mkv')
    const engine = new TorrentEngine(
      {} as TorrentHelperClient,
      {
        get: () => ({
          maxDownloadRateBytesPerSecond: 0,
          maxUploadRateBytesPerSecond: 0,
          torrentSeedAfterComplete: false,
        }),
      } as unknown as SettingsService,
      logger,
    )
    const preview = {
      title: 'Sintel',
      totalBytes: 10,
      files: details.files,
      fileCount: 1,
      infoHash: INFO_HASH,
      hashVersion: 1 as const,
      isPrivate: false,
      trackers: [],
      sourceKind: 'file' as const,
      createdAt: null,
      createdBy: null,
      comment: null,
      webSeedCount: 0,
    }

    const selection = engine.resolveSelection(
      torrentEnginePreview(preview, 'C:/metadata.torrent'),
      { fileIndices: [0] },
    )

    expect(selection.requiredDependencies).toEqual(['torrent-helper'])
  })

  it('fills priorities from legacy fileIndices when starting a job', async () => {
    const details = detailsFor('Sintel/a.mkv', 'Sintel/b.mkv')
    const calls: number[][] = []
    const controller = new AbortController()
    const engine = new TorrentEngine(
      {
        configure: async () => ({}),
        onEvent: () => () => undefined,
        add: async (params: { filePriorities: number[] }) => {
          calls.push(params.filePriorities)
          setTimeout(() => controller.abort('pause'), 0)
          return statusFor()
        },
        pause: async () => statusFor(),
      } as unknown as TorrentHelperClient,
      {
        get: () => ({
          maxDownloadRateBytesPerSecond: 0,
          maxUploadRateBytesPerSecond: 0,
        }),
      } as unknown as SettingsService,
      logger,
    )
    const selection = legacySelection(details)
    const job = jobFor('job-1', details)
    const ctx = {
      job,
      selection,
      workspaceDir: 'C:/tmp',
      resume: false,
      concurrentFragments: 1,
      maxDownloadRateBytesPerSecond: 0,
      maxUploadRateBytesPerSecond: 0,
      signal: controller.signal,
      logger,
      dependencies: { resolve: () => null },
      emit: () => undefined,
    } as unknown as EngineRunContext

    await expect(engine.start(job, ctx)).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toEqual([4, 0])
  })
})
