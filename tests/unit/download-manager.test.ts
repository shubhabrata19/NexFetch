import { afterEach, describe, expect, it, vi } from 'vitest'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DomainError } from '@shared/domain/errors'
import type {
  DownloadEngine,
  EngineCapabilities,
  EnginePreviewData,
  EngineRunContext,
  EngineSelection,
} from '@shared/domain/engine'
import type { DownloadSource } from '@shared/domain/job'
import type {
  TorrentJobDetails,
  TorrentPreview,
  TorrentResolvedSelection,
} from '@shared/domain/torrent'
import { DownloadManager } from '@main/download/download-manager'
import type { TorrentMetadataProvider } from '@main/download/download-manager'
import { JsonJobRepository } from '@main/download/job-repository'
import type { PersistedJobRecord } from '@main/download/job-repository'
import { PreviewCache } from '@main/download/preview-cache'
import { EngineRegistry } from '@main/engines/registry'
import type { DependencyService } from '@main/services/dependency-service'
import { FileService } from '@main/services/file-service'
import { Logger } from '@main/services/logger'
import type { MediaVerifier } from '@main/services/media-verifier'
import { SettingsService } from '@main/services/settings-service'

const source: DownloadSource = {
  kind: 'youtube',
  videoId: 'dQw4w9WgXcQ',
  canonicalUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
}

const capabilities: EngineCapabilities = {
  preview: true,
  selectableFormats: true,
  fileSelection: false,
  audioOnly: false,
  directOutput: false,
  pauseResume: false,
  resumeAfterRestart: false,
  checksumVerification: false,
  seeding: false,
  liveSpeed: true,
  eta: true,
  peerStats: false,
  parallelFragmentDownloads: false,
}

const temporaryDirectories: string[] = []

function createFixture(
  initialMode: 'complete' | 'hang',
  options: {
    pauseResume?: boolean
    resumeAfterRestart?: boolean
    torrentMetadata?: TorrentMetadataProvider
  } = {},
): {
  manager: DownloadManager
  settings: SettingsService
  jobs: JsonJobRepository
  destination: string
  previewToken: string
  jobEvents: string[]
  setMode: (mode: 'complete' | 'hang') => void
} {
  const state = { mode: initialMode }
  const directory = mkdtempSync(join(tmpdir(), 'nexfetch-manager-'))
  temporaryDirectories.push(directory)
  const destination = join(directory, 'downloads')
  const settings = new SettingsService({
    filePath: join(directory, 'settings.json'),
    defaultDownloadDirectory: destination,
  })
  settings.update({ maxConcurrentDownloads: 1 })

  const engine: DownloadEngine = {
    id: 'fake',
    displayName: 'Fake',
    capabilities: {
      ...capabilities,
      pauseResume: options.pauseResume ?? false,
      resumeAfterRestart: options.resumeAfterRestart ?? false,
    },
    match: (input) =>
      input.kind === 'text' && input.value === 'fake:'
        ? { kind: 'supported', source, priority: 100 }
        : null,
    resolveSelection: () => ({
      engineId: 'fake',
      data: {},
      requiredDependencies: [],
      filenameBase: 'fake-output',
      details: null,
      verification: null,
    }),
    setLimits: async () => undefined,
    setFilePriorities: async (_job, selection, filePriorities) => {
      const details = selection.details?.engineId === 'torrent' ? selection.details : null
      return {
        ...selection,
        data: {
          ...(selection.data as Record<string, unknown>),
          filePriorities,
          fileIndices: filePriorities.flatMap((priority, index) => (priority > 0 ? [index] : [])),
        },
        details: details
          ? {
              ...details,
              files: details.files.map((file) => {
                const priority = filePriorities[file.index] ?? 0
                return { ...file, priority, selected: priority > 0 }
              }),
            }
          : selection.details,
      }
    },
    start: async (_job, ctx: EngineRunContext) => {
      ctx.emit({ type: 'phase', phase: 'downloading' })
      ctx.emit({ type: 'progress', downloadedBytes: 50, totalBytes: 100 })

      if (state.mode === 'hang') {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, 10_000)
          const onAbort = (): void => {
            clearTimeout(timer)
            ctx.signal.removeEventListener('abort', onAbort)
            reject(new DomainError('CANCELLED', 'cancelled'))
          }
          ctx.signal.addEventListener('abort', onAbort, { once: true })
        })
      }

      const outputPath = join(ctx.workspaceDir, 'fake-output.mp4')
      await writeFile(outputPath, 'fake media')
      return { output: { kind: 'file', path: outputPath }, totalBytes: 10 }
    },
  }

  const registry = new EngineRegistry()
  registry.register(engine)
  const previews = new PreviewCache()
  const preview: EnginePreviewData = {
    engineId: 'fake',
    source,
    title: 'Fake download',
    subtitle: null,
    thumbnailUrl: null,
    durationSeconds: 10,
    data: {},
  }
  const previewToken = previews.put(preview).token

  const jobEvents: string[] = []
  const jobs = new JsonJobRepository(join(directory, 'jobs.json'))
  const manager = new DownloadManager({
    registry,
    jobs,
    settings,
    files: new FileService(),
    verifier: {} as MediaVerifier,
    dependencies: {
      resolveExecutable: () => null,
    } as unknown as DependencyService,
    previews,
    logger: new Logger(join(directory, 'logs')),
    torrentMetadata: options.torrentMetadata,
    onJobChanged: (job) => jobEvents.push(`${job.id}:${job.status}`),
    onJobRemoved: () => undefined,
  })

  return {
    manager,
    settings,
    jobs,
    destination,
    previewToken,
    jobEvents,
    setMode: (mode) => {
      state.mode = mode
    },
  }
}

function persistedJob(overrides: Partial<PersistedJobRecord> = {}): PersistedJobRecord {
  const now = new Date().toISOString()
  return {
    id: 'recovered-job',
    revision: 1,
    engineId: 'fake',
    source,
    title: 'Recovered job',
    status: 'queued',
    progress: {
      downloadedBytes: 10,
      totalBytes: 100,
      percent: 10,
      bytesPerSecond: 5,
      etaSeconds: 18,
    },
    destination: 'C:\\downloads',
    output: null,
    details: null,
    error: null,
    attempt: 1,
    createdAt: now,
    updatedAt: now,
    startedAt: now,
    completedAt: null,
    scheduledAt: null,
    selection: null,
    workspaceDirectory: null,
    ...overrides,
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  throw new Error('Timed out waiting for condition')
}

const TORRENT_HASH = '08ada5a7a6183aae1e09d831df6748d566095a10'

function torrentPreview(): TorrentPreview {
  return {
    title: 'Sintel',
    totalBytes: 123,
    files: [
      {
        index: 0,
        path: 'Sintel/Sintel.mp4',
        name: 'Sintel.mp4',
        sizeBytes: 123,
        selected: true,
        priority: 4,
        executable: false,
        downloadedBytes: null,
      },
    ],
    fileCount: 1,
    infoHash: TORRENT_HASH,
    hashVersion: 1,
    isPrivate: false,
    trackers: [],
    sourceKind: 'infohash',
    createdAt: null,
    createdBy: null,
    comment: null,
    webSeedCount: 0,
  }
}

function torrentDetailsFor(paths: string[]): TorrentJobDetails {
  return {
    engineId: 'torrent',
    infoHash: TORRENT_HASH,
    hashVersion: 1,
    isPrivate: false,
    files: paths.map((path, index) => ({
      index,
      path,
      name: path.split('/').pop() ?? path,
      sizeBytes: 10,
      selected: true,
      priority: 4,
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

function metadataProvider(): {
  provider: TorrentMetadataProvider
  release: (value: { preview: TorrentPreview; metadataPath: string }) => void
  fail: (error: Error) => void
} {
  let release: ((value: { preview: TorrentPreview; metadataPath: string }) => void) | null = null
  let fail: ((error: Error) => void) | null = null

  return {
    provider: {
      resolve: (_infoHash, _hashVersion, signal) =>
        new Promise((resolve, reject) => {
          const onAbort = (): void => {
            reject(new DomainError('CANCELLED', 'cancelled'))
          }
          signal.addEventListener('abort', onAbort, { once: true })
          release = (value) => {
            signal.removeEventListener('abort', onAbort)
            resolve(value)
          }
          fail = (error) => {
            signal.removeEventListener('abort', onAbort)
            reject(error)
          }
        }),
      createSelection: () => ({
        engineId: 'fake',
        data: {},
        requiredDependencies: [],
        filenameBase: 'torrent',
        details: null,
        verification: null,
      }),
    },
    release: (value) => release?.(value),
    fail: (error) => fail?.(error),
  }
}

afterEach(() => {
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
})

describe('download manager', () => {
  it('runs a job through queue, finalization, and completion', async () => {
    const fixture = createFixture('complete')
    const job = await fixture.manager.createJob({
      previewToken: fixture.previewToken,
      selection: { mode: 'best-up-to-4k' },
      destination: fixture.destination,
    })

    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'completed')
    await waitFor(() => fixture.jobEvents.some((event) => event.endsWith(':completed')))
    const completed = fixture.manager.getJob(job.id)
    expect(completed?.progress.percent).toBe(100)
    expect(completed?.output?.files[0]?.path).toBe(join(fixture.destination, 'fake-output.mp4'))
    expect(existsSync(completed?.output?.files[0]?.path ?? '')).toBe(true)
    expect(fixture.jobEvents.some((event) => event.endsWith(':downloading'))).toBe(true)
    expect(fixture.jobEvents.some((event) => event.endsWith(':completed'))).toBe(true)

    await fixture.manager.removeJob(job.id)
    expect(fixture.manager.getJob(job.id)).toBeNull()
    expect(existsSync(completed?.output?.files[0]?.path ?? '')).toBe(true)
    await fixture.manager.shutdown()
  })

  it('cancels an active job and cleans its workspace', async () => {
    const fixture = createFixture('hang')
    const job = await fixture.manager.createJob({
      previewToken: fixture.previewToken,
      selection: { mode: 'best-up-to-4k' },
      destination: fixture.destination,
    })

    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'downloading')
    const cancelled = await fixture.manager.cancelJob(job.id)
    expect(cancelled.status).toBe('cancelled')
    expect(existsSync(join(fixture.destination, '.nexfetch-tmp', job.id))).toBe(false)
    await fixture.manager.shutdown()
  })

  it('retries a cancelled job and completes it', async () => {
    const fixture = createFixture('hang')
    const job = await fixture.manager.createJob({
      previewToken: fixture.previewToken,
      selection: { mode: 'best-up-to-4k' },
      destination: fixture.destination,
    })

    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'downloading')
    await fixture.manager.cancelJob(job.id)
    fixture.setMode('complete')

    const retried = await fixture.manager.retryJob(job.id)
    expect(['queued', 'resolving', 'downloading']).toContain(retried.status)
    expect(retried.attempt).toBe(2)

    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'completed')
    await waitFor(() => fixture.jobEvents.includes(`${job.id}:completed`))
    const completed = fixture.manager.getJob(job.id)
    expect(existsSync(completed?.output?.files[0]?.path ?? '')).toBe(true)
    await fixture.manager.removeJob(job.id)
    await fixture.manager.shutdown()
  })

  it('pauses and resumes a capable job without deleting its workspace', async () => {
    const fixture = createFixture('hang', { pauseResume: true })
    const job = await fixture.manager.createJob({
      previewToken: fixture.previewToken,
      selection: { mode: 'best-up-to-4k' },
      destination: fixture.destination,
    })

    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'downloading')
    const paused = await fixture.manager.pauseJob(job.id)
    expect(paused.status).toBe('paused')
    expect(existsSync(join(fixture.destination, '.nexfetch-tmp', job.id))).toBe(true)

    fixture.setMode('complete')
    const resumed = await fixture.manager.resumeJob(job.id)
    expect(['queued', 'resolving', 'downloading']).toContain(resumed.status)
    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'completed')
    await waitFor(() => fixture.jobEvents.includes(`${job.id}:completed`))
    await fixture.manager.shutdown()
  })

  it('starts a scheduled job when its time arrives', async () => {
    const fixture = createFixture('complete')
    const job = await fixture.manager.createJob({
      previewToken: fixture.previewToken,
      selection: { mode: 'best-up-to-4k' },
      destination: fixture.destination,
      scheduledAt: new Date(Date.now() + 150).toISOString(),
    })

    expect(job.status).toBe('queued')
    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'completed', 4000)
    await fixture.manager.shutdown()
  })

  it('recovers resumable interrupted jobs and fails non-resumable ones', () => {
    const resumable = createFixture('complete', { resumeAfterRestart: true })
    resumable.jobs.save(
      persistedJob({
        id: 'resumable',
        status: 'downloading',
        workspaceDirectory: join(resumable.destination, '.nexfetch-tmp', 'resumable'),
      }),
    )
    resumable.manager.recoverInterruptedJobs()
    expect(resumable.manager.getJob('resumable')?.status).toBe('queued')

    const nonResumable = createFixture('complete')
    nonResumable.jobs.save(
      persistedJob({
        id: 'not-resumable',
        status: 'downloading',
        workspaceDirectory: null,
      }),
    )
    nonResumable.manager.recoverInterruptedJobs()
    expect(nonResumable.manager.getJob('not-resumable')?.status).toBe('failed')

    void resumable.manager.shutdown()
    void nonResumable.manager.shutdown()
  })

  it('leaves queued and paused jobs untouched during recovery', () => {
    const fixture = createFixture('complete')
    fixture.jobs.save(persistedJob({ id: 'queued', status: 'queued' }))
    fixture.jobs.save(persistedJob({ id: 'paused', status: 'paused' }))

    fixture.manager.recoverInterruptedJobs()
    expect(fixture.manager.getJob('queued')?.status).toBe('queued')
    expect(fixture.manager.getJob('paused')?.status).toBe('paused')
    void fixture.manager.shutdown()
  })

  it('creates a metadata job immediately and transitions it to setup', async () => {
    const metadata = metadataProvider()
    const fixture = createFixture('complete', { torrentMetadata: metadata.provider })
    const job = await fixture.manager.startMetadataLookup(TORRENT_HASH)

    expect(job.status).toBe('metadata')
    expect(job.details?.engineId).toBe('torrent')
    expect(fixture.manager.listJobs().some((entry) => entry.id === job.id)).toBe(true)

    metadata.release({ preview: torrentPreview(), metadataPath: 'C:/metadata.torrent' })
    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'setup')

    const setup = fixture.manager.getJob(job.id)
    expect(setup?.title).toBe('Sintel')
    expect(setup?.source.kind).toBe('torrent')
    expect(setup?.progress.totalBytes).toBe(123)
    await fixture.manager.removeJob(job.id)
    await fixture.manager.shutdown()
  })

  it('cancels a metadata lookup and rejects duplicate hashes', async () => {
    const metadata = metadataProvider()
    const fixture = createFixture('complete', { torrentMetadata: metadata.provider })
    const job = await fixture.manager.startMetadataLookup(TORRENT_HASH)

    await expect(fixture.manager.startMetadataLookup(TORRENT_HASH)).rejects.toMatchObject({
      code: 'TORRENT_DUPLICATE',
    })

    const cancelled = await fixture.manager.cancelJob(job.id)
    expect(cancelled.status).toBe('cancelled')
    await fixture.manager.removeJob(job.id)
    await fixture.manager.shutdown()
  })

  it('persists per-torrent transfer limits in job details and selection', async () => {
    const fixture = createFixture('complete')
    const details: TorrentJobDetails = {
      engineId: 'torrent',
      infoHash: TORRENT_HASH,
      hashVersion: 1,
      isPrivate: false,
      files: [],
      trackers: [],
      peers: [],
      seedsConnected: 0,
      seedsAvailable: 0,
      peersConnected: 0,
      peersAvailable: 0,
      downloadRateBytesPerSecond: 0,
      uploadRateBytesPerSecond: 0,
      uploadedBytes: 0,
      ratio: 0,
      downloadLimitBytesPerSecond: null,
      uploadLimitBytesPerSecond: null,
      maxConnections: null,
      seedAfterComplete: false,
      discovery: {
        dht: true,
        pex: true,
        lsd: true,
        natMapping: true,
        natStatus: null,
        listenPort: null,
        incomingConnections: false,
        dhtNodes: 10,
        webSeeds: 'disabled',
      },
    }
    const resolved: TorrentResolvedSelection = {
      metadataPath: 'C:/metadata.torrent',
      infoHash: TORRENT_HASH,
      hashVersion: 1,
      title: 'Limits torrent',
      isPrivate: false,
      fileCount: 0,
      fileIndices: [],
      filePriorities: [],
      downloadLimitBytesPerSecond: null,
      uploadLimitBytesPerSecond: null,
      maxConnections: null,
      seedAfterComplete: false,
    }
    const selection: EngineSelection = {
      engineId: 'torrent',
      data: resolved,
      requiredDependencies: [],
      filenameBase: 'limits-torrent',
      details,
      verification: null,
    }
    fixture.jobs.save(
      persistedJob({
        id: 'limits-job',
        engineId: 'fake',
        source: {
          kind: 'torrent',
          infoHash: TORRENT_HASH,
          hashVersion: 1,
          sourceKind: 'infohash',
          displayName: 'Limits torrent',
        },
        status: 'downloading',
        details,
        selection,
      }),
    )

    const updated = await fixture.manager.setTorrentLimits('limits-job', 1024, 2048, 75)
    expect(updated.details?.engineId).toBe('torrent')
    if (updated.details?.engineId === 'torrent') {
      expect(updated.details.downloadLimitBytesPerSecond).toBe(1024)
      expect(updated.details.uploadLimitBytesPerSecond).toBe(2048)
      expect(updated.details.maxConnections).toBe(75)
    }

    const persisted = fixture.jobs.get('limits-job')
    const data = persisted?.selection?.data as TorrentResolvedSelection
    expect(data.downloadLimitBytesPerSecond).toBe(1024)
    expect(data.uploadLimitBytesPerSecond).toBe(2048)
    expect(data.maxConnections).toBe(75)
    await fixture.manager.shutdown()
  })

  it('updates the selected files of a downloading torrent', async () => {
    const fixture = createFixture('complete')
    const details = torrentDetailsFor(['Sintel/Sintel.mp4', 'Sintel/extra.mkv'])
    details.files = details.files.map((file) => ({
      ...file,
      selected: file.index === 0,
      priority: file.index === 0 ? 4 : 0,
    }))
    const resolved: TorrentResolvedSelection = {
      metadataPath: 'C:/metadata.torrent',
      infoHash: TORRENT_HASH,
      hashVersion: 1,
      title: 'Sintel',
      isPrivate: false,
      fileCount: 2,
      fileIndices: [0],
      filePriorities: [4, 0],
      downloadLimitBytesPerSecond: null,
      uploadLimitBytesPerSecond: null,
      maxConnections: null,
      seedAfterComplete: false,
    }
    const selection: EngineSelection = {
      engineId: 'torrent',
      data: resolved,
      requiredDependencies: [],
      filenameBase: 'sintel',
      details,
      verification: null,
    }
    fixture.jobs.save(
      persistedJob({
        id: 'files-job',
        engineId: 'fake',
        source: {
          kind: 'torrent',
          infoHash: TORRENT_HASH,
          hashVersion: 1,
          sourceKind: 'infohash',
          displayName: 'Sintel',
        },
        status: 'downloading',
        details,
        selection,
      }),
    )

    const updated = await fixture.manager.setTorrentFilePriorities('files-job', [4, 7])
    expect(updated.details?.engineId).toBe('torrent')
    if (updated.details?.engineId === 'torrent') {
      expect(updated.details.files.map((file) => file.selected)).toEqual([true, true])
      expect(updated.details.files.map((file) => file.priority)).toEqual([4, 7])
    }

    const persisted = fixture.jobs.get('files-job')
    const data = persisted?.selection?.data as TorrentResolvedSelection
    expect(data.fileIndices).toEqual([0, 1])
    expect(data.filePriorities).toEqual([4, 7])
    expect(fixture.jobEvents).toContain('files-job:downloading')
    await fixture.manager.shutdown()
  })

  it('rejects file selection changes after a torrent completes', async () => {
    const fixture = createFixture('complete')
    fixture.jobs.save(
      persistedJob({
        id: 'done-job',
        engineId: 'fake',
        source: {
          kind: 'torrent',
          infoHash: TORRENT_HASH,
          hashVersion: 1,
          sourceKind: 'infohash',
          displayName: 'Sintel',
        },
        status: 'completed',
        details: torrentDetailsFor(['Sintel/Sintel.mp4']),
      }),
    )

    await expect(fixture.manager.setTorrentFilePriorities('done-job', [4])).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    })
    await fixture.manager.shutdown()
  })

  it('keeps metadata jobs visible when the lookup fails', async () => {
    const metadata = metadataProvider()
    const fixture = createFixture('complete', { torrentMetadata: metadata.provider })
    const job = await fixture.manager.startMetadataLookup(TORRENT_HASH)

    metadata.fail(new DomainError('TORRENT_NO_PEERS', 'No peers shared metadata.'))
    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'failed')

    const failed = fixture.manager.getJob(job.id)
    expect(failed?.error?.code).toBe('TORRENT_NO_PEERS')
    expect(failed?.details?.engineId === 'torrent' ? failed.details.lookup?.phase : null).toBe(
      'failed',
    )
    await fixture.manager.removeJob(job.id)
    await fixture.manager.shutdown()
  })

  it('deletes torrent payload files when removal asks for it', async () => {
    const fixture = createFixture('complete')
    const job = await fixture.manager.createJob({
      previewToken: fixture.previewToken,
      selection: { mode: 'best-up-to-4k' },
      destination: fixture.destination,
    })
    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'completed')
    await waitFor(() => fixture.jobEvents.includes(`${job.id}:completed`))

    const outputPath = join(fixture.destination, 'fake-output.mp4')
    expect(existsSync(outputPath)).toBe(true)

    const persisted = fixture.jobs.get(job.id)
    expect(persisted).not.toBeNull()
    fixture.jobs.save({
      ...persisted!,
      engineId: 'torrent',
      details: torrentDetailsFor(['fake-output.mp4']),
    })

    await fixture.manager.removeJob(job.id, { deleteFiles: true })

    expect(fixture.manager.getJob(job.id)).toBeNull()
    expect(existsSync(outputPath)).toBe(false)
    await fixture.manager.shutdown()
  })

  it('keeps the job when some payload files cannot be deleted', async () => {
    const fixture = createFixture('complete')
    const job = await fixture.manager.createJob({
      previewToken: fixture.previewToken,
      selection: { mode: 'best-up-to-4k' },
      destination: fixture.destination,
    })
    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'completed')
    await waitFor(() => fixture.jobEvents.includes(`${job.id}:completed`))

    const persisted = fixture.jobs.get(job.id)
    expect(persisted).not.toBeNull()
    fixture.jobs.save({
      ...persisted!,
      engineId: 'torrent',
      details: torrentDetailsFor(['fake-output.mp4', '../outside.txt']),
    })

    await expect(fixture.manager.removeJob(job.id, { deleteFiles: true })).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
    expect(fixture.manager.getJob(job.id)).not.toBeNull()

    // Removing again without deleting files clears the entry.
    await fixture.manager.removeJob(job.id)
    expect(fixture.manager.getJob(job.id)).toBeNull()
    await fixture.manager.shutdown()
  })

  it('removes cached torrent metadata when the last referencing job is removed', async () => {
    const removeMetadata = vi.fn(async () => undefined)
    const fixture = createFixture('complete', {
      torrentMetadata: {
        resolve: async () => {
          throw new Error('not used')
        },
        createSelection: () => ({
          engineId: 'torrent',
          data: {},
          requiredDependencies: [],
          filenameBase: 'torrent',
          details: null,
          verification: null,
        }),
        removeMetadata,
      },
    })
    fixture.jobs.save(
      persistedJob({
        id: 'torrent-done',
        engineId: 'torrent',
        source: {
          kind: 'torrent',
          infoHash: TORRENT_HASH,
          hashVersion: 1,
          sourceKind: 'infohash',
          displayName: 'Sintel',
        },
        status: 'completed',
        details: torrentDetailsFor(['Sintel/Sintel.mp4']),
      }),
    )

    await fixture.manager.removeJob('torrent-done')

    expect(removeMetadata).toHaveBeenCalledTimes(1)
    expect(removeMetadata).toHaveBeenCalledWith(TORRENT_HASH)
    await fixture.manager.shutdown()
  })

  it('keeps cached torrent metadata while another job still references the hash', async () => {
    const removeMetadata = vi.fn(async () => undefined)
    const fixture = createFixture('complete', {
      torrentMetadata: {
        resolve: async () => {
          throw new Error('not used')
        },
        createSelection: () => ({
          engineId: 'torrent',
          data: {},
          requiredDependencies: [],
          filenameBase: 'torrent',
          details: null,
          verification: null,
        }),
        removeMetadata,
      },
    })
    const shared = {
      engineId: 'torrent' as const,
      source: {
        kind: 'torrent' as const,
        infoHash: TORRENT_HASH,
        hashVersion: 1 as const,
        sourceKind: 'infohash' as const,
        displayName: 'Sintel',
      },
      status: 'completed' as const,
      details: torrentDetailsFor(['Sintel/Sintel.mp4']),
    }
    fixture.jobs.save(persistedJob({ ...shared, id: 'torrent-one' }))
    fixture.jobs.save(persistedJob({ ...shared, id: 'torrent-two' }))

    await fixture.manager.removeJob('torrent-one')
    expect(removeMetadata).not.toHaveBeenCalled()

    await fixture.manager.removeJob('torrent-two')
    expect(removeMetadata).toHaveBeenCalledTimes(1)
    await fixture.manager.shutdown()
  })

  it('does not touch torrent metadata when removing a non-torrent job', async () => {
    const removeMetadata = vi.fn(async () => undefined)
    const fixture = createFixture('complete', {
      torrentMetadata: {
        resolve: async () => {
          throw new Error('not used')
        },
        createSelection: () => ({
          engineId: 'torrent',
          data: {},
          requiredDependencies: [],
          filenameBase: 'torrent',
          details: null,
          verification: null,
        }),
        removeMetadata,
      },
    })
    const job = await fixture.manager.createJob({
      previewToken: fixture.previewToken,
      selection: { mode: 'best-up-to-4k' },
      destination: fixture.destination,
    })
    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'completed')

    await fixture.manager.removeJob(job.id)
    expect(removeMetadata).not.toHaveBeenCalled()
    await fixture.manager.shutdown()
  })

  it('removes a paused job and its workspace', async () => {
    const fixture = createFixture('hang', { pauseResume: true })
    const job = await fixture.manager.createJob({
      previewToken: fixture.previewToken,
      selection: { mode: 'best-up-to-4k' },
      destination: fixture.destination,
    })

    await waitFor(() => fixture.manager.getJob(job.id)?.status === 'downloading')
    await fixture.manager.pauseJob(job.id)
    expect(existsSync(join(fixture.destination, '.nexfetch-tmp', job.id))).toBe(true)

    await fixture.manager.removeJob(job.id)

    expect(fixture.manager.getJob(job.id)).toBeNull()
    expect(existsSync(join(fixture.destination, '.nexfetch-tmp', job.id))).toBe(false)
    await fixture.manager.shutdown()
  })
})
