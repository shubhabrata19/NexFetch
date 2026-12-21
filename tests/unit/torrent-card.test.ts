import { describe, expect, it } from 'vitest'
import type { DownloadJob, JobProgress } from '@shared/domain/job'
import type { TorrentFileEntry, TorrentJobDetails } from '@shared/domain/torrent'
import { buildTorrentCardModel } from '@renderer/features/torrent/torrent-card'

const KB = 1024
const MB = 1024 * KB
const GB = 1024 * MB

function file(index: number, sizeBytes: number): TorrentFileEntry {
  return {
    index,
    path: `file-${index}.mkv`,
    name: `file-${index}.mkv`,
    sizeBytes,
    selected: true,
    priority: 4,
    executable: false,
    downloadedBytes: 0,
  }
}

function makeDetails(overrides: Partial<TorrentJobDetails> = {}): TorrentJobDetails {
  return {
    engineId: 'torrent',
    infoHash: 'a'.repeat(40),
    hashVersion: 1,
    isPrivate: false,
    files: [file(0, 2.8 * GB)],
    trackers: [],
    peers: [],
    seedsConnected: 3,
    seedsAvailable: 3,
    peersConnected: 3,
    peersAvailable: null,
    downloadRateBytesPerSecond: 163 * KB,
    uploadRateBytesPerSecond: 8.2 * KB,
    uploadedBytes: 110 * MB,
    ratio: 0.42,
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
      dhtNodes: 45,
      webSeeds: 'disabled',
    },
    ...overrides,
  }
}

function progress(overrides: Partial<JobProgress> = {}): JobProgress {
  return {
    downloadedBytes: 340 * MB,
    totalBytes: 2.8 * GB,
    percent: 12,
    bytesPerSecond: 163 * KB,
    etaSeconds: 4 * 3600 + 20 * 60,
    ...overrides,
  }
}

function makeJob(overrides: Partial<DownloadJob> = {}): DownloadJob {
  return {
    id: 'job-1',
    revision: 1,
    engineId: 'torrent',
    source: {
      kind: 'torrent',
      infoHash: 'a'.repeat(40),
      hashVersion: 1,
      sourceKind: 'infohash',
      displayName: 'Demo torrent',
    },
    title: 'Demo torrent with a long name',
    status: 'downloading',
    progress: progress(),
    destination: 'C:\\Downloads',
    output: null,
    details: makeDetails(),
    error: null,
    attempt: 1,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    startedAt: '2026-01-01T00:00:00.000Z',
    completedAt: null,
    scheduledAt: null,
    ...overrides,
  }
}

describe('torrent card model', () => {
  it('shows progress, size, ETA, and transfer speeds while downloading', () => {
    const model = buildTorrentCardModel(makeJob(), makeDetails())

    expect(model.progress).toEqual({ kind: 'determinate', percent: 12, tone: 'accent' })
    expect(model.context).toEqual({ left: '340 MB of 2.8 GB', right: 'ETA 4h 20m' })
    expect(model.metrics).toEqual([
      { label: 'Download', value: '163 KB/s' },
      { label: 'Upload', value: '8.2 KB/s' },
    ])
    expect(model.toggle).toBe('pause')
    expect(model.close).toBe('remove')
  })

  it('offers resume and dashes for unavailable live values when paused', () => {
    const model = buildTorrentCardModel(
      makeJob({
        status: 'paused',
        progress: progress({ percent: 45, bytesPerSecond: null, etaSeconds: null }),
      }),
      makeDetails({ uploadRateBytesPerSecond: null }),
    )

    expect(model.progress).toEqual({ kind: 'determinate', percent: 45, tone: 'neutral' })
    expect(model.context).toEqual({ left: '340 MB of 2.8 GB', right: 'ETA —' })
    expect(model.metrics.map((metric) => metric.value)).toEqual(['—', '—'])
    expect(model.toggle).toBe('resume')
  })

  it('uses an indeterminate bar when percent is unknown', () => {
    const model = buildTorrentCardModel(
      makeJob({
        progress: progress({
          downloadedBytes: null,
          totalBytes: null,
          percent: null,
          bytesPerSecond: null,
          etaSeconds: null,
        }),
      }),
      null,
    )

    expect(model.progress).toEqual({ kind: 'indeterminate', percent: null, tone: 'accent' })
    expect(model.context).toEqual({ left: '—', right: 'ETA —' })
    expect(model.metrics.map((metric) => metric.value)).toEqual(['—', '—'])
  })

  it('shows seeding upload, ratio, and speeds', () => {
    const model = buildTorrentCardModel(
      makeJob({
        status: 'seeding',
        progress: progress({
          downloadedBytes: 2.8 * GB,
          percent: 100,
          bytesPerSecond: 0,
          etaSeconds: null,
        }),
      }),
      makeDetails(),
    )

    expect(model.progress).toEqual({ kind: 'determinate', percent: 100, tone: 'success' })
    expect(model.context).toEqual({ left: 'Uploaded 110 MB', right: 'Ratio 0.42' })
    expect(model.metrics).toEqual([
      { label: 'Upload', value: '8.2 KB/s' },
      { label: 'Download', value: '—' },
    ])
    expect(model.toggle).toBe('pause')
  })

  it('shows size, files, uploaded bytes, and ratio when completed', () => {
    const model = buildTorrentCardModel(
      makeJob({
        status: 'completed',
        progress: progress({ downloadedBytes: 2 * GB, totalBytes: null, percent: 100 }),
      }),
      makeDetails({ files: [file(0, 1.5 * GB), file(1, 0.5 * GB)] }),
    )

    expect(model.progress).toEqual({ kind: 'determinate', percent: 100, tone: 'success' })
    expect(model.context).toEqual({ left: '2.0 GB · 2 files' })
    expect(model.metrics).toEqual([
      { label: 'Uploaded', value: '110 MB' },
      { label: 'Ratio', value: '0.42' },
    ])
    expect(model.toggle).toBeNull()
    expect(model.close).toBe('remove')
  })

  it('shows size, file count, and privacy for setup jobs', () => {
    const model = buildTorrentCardModel(
      makeJob({
        status: 'setup',
        progress: progress({
          downloadedBytes: null,
          totalBytes: null,
          percent: null,
          bytesPerSecond: null,
          etaSeconds: null,
        }),
      }),
      makeDetails({
        isPrivate: true,
        files: [file(0, 1.5 * GB), file(1, 0.5 * GB)],
      }),
    )

    expect(model.progress).toEqual({ kind: 'none', percent: null, tone: 'neutral' })
    expect(model.context).toEqual({ left: 'Ready to start', right: 'Private' })
    expect(model.metrics).toEqual([
      { label: 'Size', value: '2.0 GB' },
      { label: 'Files', value: '2' },
    ])
    expect(model.toggle).toBeNull()
    expect(model.close).toBe('discard-setup')
  })

  it('uses elapsed time, DHT nodes, and hash version for metadata lookups', () => {
    const details = makeDetails({
      lookup: {
        phase: 'searching',
        startedAt: '2026-01-01T00:00:00.000Z',
        elapsedMs: 80_000,
        peers: 12,
        dhtNodes: 45,
        message: 'Searching',
      },
    })
    const model = buildTorrentCardModel(makeJob({ status: 'metadata', details }), details)

    expect(model.progress).toEqual({ kind: 'indeterminate', percent: null, tone: 'accent' })
    expect(model.context).toEqual({ left: 'Finding metadata on DHT', right: 'DHT 45 nodes' })
    expect(model.metrics).toEqual([
      { label: 'Elapsed', value: '1m 20s' },
      { label: 'Hash version', value: 'v1' },
    ])
    expect(model.toggle).toBeNull()
    expect(model.close).toBe('cancel-lookup')
  })

  it('shows a concise failure note for failed downloads', () => {
    const model = buildTorrentCardModel(
      makeJob({
        status: 'failed',
        error: {
          code: 'DISK_FULL',
          message: 'Not enough disk space.',
          retryable: true,
          diagnosticId: 'diag-1',
        },
      }),
      makeDetails(),
    )

    expect(model.progress).toEqual({ kind: 'determinate', percent: 12, tone: 'danger' })
    expect(model.context).toEqual({ left: '340 MB of 2.8 GB' })
    expect(model.metrics).toEqual([])
    expect(model.note).toEqual({ text: 'Not enough disk space.', tone: 'danger' })
    expect(model.toggle).toBeNull()
    expect(model.close).toBe('remove')
  })

  it('handles queued, verifying, and failed metadata lookup states', () => {
    const queued = buildTorrentCardModel(
      makeJob({
        status: 'queued',
        progress: progress({
          downloadedBytes: null,
          totalBytes: null,
          percent: null,
          bytesPerSecond: null,
          etaSeconds: null,
        }),
      }),
      makeDetails(),
    )
    expect(queued.progress.kind).toBe('indeterminate')
    expect(queued.toggle).toBe('pause')

    const verifying = buildTorrentCardModel(makeJob({ status: 'verifying' }), makeDetails())
    expect(verifying.progress).toEqual({ kind: 'determinate', percent: 12, tone: 'accent' })
    expect(verifying.toggle).toBeNull()

    const lookupDetails = makeDetails({
      lookup: {
        phase: 'failed',
        startedAt: '2026-01-01T00:00:00.000Z',
        elapsedMs: 30_000,
        peers: 0,
        dhtNodes: null,
        message: 'No peers found',
      },
    })
    const lookupFailure = buildTorrentCardModel(
      makeJob({
        status: 'failed',
        details: lookupDetails,
        error: {
          code: 'TORRENT_NO_PEERS',
          message: 'No peers were found.',
          retryable: true,
          diagnosticId: 'diag-2',
        },
      }),
      lookupDetails,
    )
    expect(lookupFailure.progress.kind).toBe('none')
    expect(lookupFailure.context).toEqual({ left: 'No metadata found', right: 'DHT — nodes' })
    expect(lookupFailure.metrics).toEqual([])
    expect(lookupFailure.toggle).toBeNull()
    expect(lookupFailure.close).toBe('remove')
  })

  it('never includes seed or peer details in any state', () => {
    const lookupDetails = makeDetails({
      lookup: {
        phase: 'searching',
        startedAt: '2026-01-01T00:00:00.000Z',
        elapsedMs: 20_000,
        peers: 12,
        dhtNodes: 45,
        message: 'Searching',
      },
    })
    const jobs: Array<[DownloadJob, TorrentJobDetails | null]> = [
      [makeJob(), makeDetails()],
      [makeJob({ status: 'paused' }), makeDetails()],
      [makeJob({ status: 'seeding' }), makeDetails()],
      [makeJob({ status: 'completed' }), makeDetails()],
      [makeJob({ status: 'setup' }), makeDetails()],
      [makeJob({ status: 'metadata', details: lookupDetails }), lookupDetails],
      [makeJob({ status: 'failed' }), makeDetails()],
    ]

    for (const [job, details] of jobs) {
      const serialized = JSON.stringify(buildTorrentCardModel(job, details)).toLowerCase()
      expect(serialized).not.toContain('seed')
      expect(serialized).not.toContain('peer')
    }
  })
})
