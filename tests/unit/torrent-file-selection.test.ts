import { describe, expect, it } from 'vitest'
import type { DownloadJob } from '@shared/domain/job'
import type { EngineSelection } from '@shared/domain/engine'
import type { TorrentJobDetails, TorrentResolvedSelection } from '@shared/domain/torrent'
import { TorrentEngine } from '@main/engines/torrent/torrent-engine'
import type { TorrentHelperClient } from '@main/engines/torrent/helper-client'
import type { HelperTorrentStatus } from '@main/engines/torrent/helper-types'
import type { Logger } from '@main/services/logger'
import type { SettingsService } from '@main/services/settings-service'

const INFO_HASH = '08ada5a7a6183aae1e09d831df6748d566095a10'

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

function selectionFor(details: TorrentJobDetails, fileIndices: number[]): EngineSelection {
  const data: TorrentResolvedSelection = {
    metadataPath: 'C:/metadata.torrent',
    infoHash: INFO_HASH,
    hashVersion: 1,
    title: 'Sintel',
    isPrivate: false,
    fileCount: details.files.length,
    fileIndices,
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

function jobFor(id = 'job-1'): DownloadJob {
  return { id } as DownloadJob
}

function createEngine(helper: Partial<TorrentHelperClient> = {}): TorrentEngine {
  return new TorrentEngine(
    helper as TorrentHelperClient,
    {} as SettingsService,
    {
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
    } as unknown as Logger,
  )
}

describe('torrent file selection', () => {
  it('updates details and selection without touching an inactive helper', async () => {
    const details = detailsFor('Sintel/a.mkv', 'Sintel/b.mkv', 'Sintel/c.mkv')
    const selection = selectionFor(details, [0])
    const engine = createEngine({
      setFileSelection: async () => {
        throw new Error('The helper must not be called without an active runtime.')
      },
    })

    const updated = await engine.setFileSelection(jobFor(), selection, [2, 0, 2])

    expect((updated.data as TorrentResolvedSelection).fileIndices).toEqual([2, 0])
    if (updated.details?.engineId === 'torrent') {
      expect(updated.details.files.map((file) => file.selected)).toEqual([true, false, true])
    }
  })

  it('rejects an empty or out-of-range selection', async () => {
    const details = detailsFor('Sintel/a.mkv', 'Sintel/b.mkv')
    const selection = selectionFor(details, [0])
    const engine = createEngine()

    await expect(engine.setFileSelection(jobFor(), selection, [])).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    })
    await expect(engine.setFileSelection(jobFor(), selection, [2])).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    })
  })

  it('keeps the live job details when updating the selection', async () => {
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

    const updated = await engine.setFileSelection(
      { id: 'job-1', details: liveDetails } as DownloadJob,
      selectionFor(details, [0]),
      [1],
    )

    if (updated.details?.engineId === 'torrent') {
      expect(updated.details.peersAvailable).toBe(12)
      expect(updated.details.files.map((file) => file.downloadedBytes)).toEqual([5, 0])
    }
  })

  it('pushes the new selection to a live helper', async () => {
    const calls: Array<{ infoHash: string; fileIndices: number[] }> = []
    const engine = createEngine({
      setFileSelection: async (infoHash, fileIndices) => {
        calls.push({ infoHash, fileIndices })
        return {} as HelperTorrentStatus
      },
    })
    const internals = engine as unknown as { active: Map<string, unknown> }
    internals.active.set('job-1', {
      infoHash: INFO_HASH,
      listener: () => undefined,
      lastStatus: null,
    })

    const details = detailsFor('Sintel/a.mkv', 'Sintel/b.mkv')
    await engine.setFileSelection(jobFor(), selectionFor(details, [0]), [1])

    expect(calls).toEqual([{ infoHash: INFO_HASH, fileIndices: [1] }])
  })
})
