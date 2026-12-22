import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import type { ZodType } from 'zod'
import type { Settings } from '@shared/ipc/contracts'
import type { DependencyService } from '../../services/dependency-service'
import { buildRestrictedEnvironment } from '../../services/process-runner'
import {
  helperPreviewSchema,
  helperRemoveSchema,
  helperResolveCancelSchema,
  helperResolveProgressSchema,
  helperResolveReadySchema,
  helperResolveStartSchema,
  helperResolveTerminalSchema,
  helperSessionConfigureSchema,
  helperShutdownSchema,
  helperTorrentCompletedSchema,
  helperTorrentErrorSchema,
  helperTorrentStatusSchema,
} from './helper-schemas'
import type {
  HelperEvent,
  HelperPreview,
  HelperResolveProgress,
  HelperTorrentStatus,
} from './helper-types'

export class TorrentHelperError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message)
    this.name = 'TorrentHelperError'
  }
}

interface HelperLogger {
  info(message: string, context?: Record<string, unknown>): void
  warn(message: string, context?: Record<string, unknown>): void
  error(message: string, context?: Record<string, unknown>): void
}

interface ResponseSchema {
  safeParse(value: unknown): { success: true; data: unknown } | { success: false }
}

interface PendingRequest {
  method: string
  schema: ResponseSchema
  resolve: (value: unknown) => void
  reject: (error: Error) => void
  timer: NodeJS.Timeout
}

interface ResolveWaiter {
  resolve: (value: { preview: HelperPreview; metadataPath: string }) => void
  reject: (error: Error) => void
  onProgress?: (progress: HelperResolveProgress) => void
}

export interface TorrentHelperPaths {
  isPackaged: boolean
  projectRoot: string
}

export type TorrentHelperDependencyResolver = Pick<DependencyService, 'resolveExecutable'>

/**
 * Resolves the helper command. Packaged builds only accept a binary that
 * `DependencyService` has verified against the generated manifest; the
 * development Python fallback is never available when packaged.
 */
export function resolveTorrentHelperCommand(
  paths: TorrentHelperPaths,
  dependencies: TorrentHelperDependencyResolver,
): {
  command: string
  args: string[]
} | null {
  const resolved = dependencies.resolveExecutable('torrent-helper')
  if (resolved) return { command: resolved.path, args: [] }

  if (paths.isPackaged) return null

  const python =
    process.platform === 'win32'
      ? join(paths.projectRoot, '.venv-torrent-helper', 'Scripts', 'python.exe')
      : join(paths.projectRoot, '.venv-torrent-helper', 'bin', 'python')
  const script = join(paths.projectRoot, 'tools', 'torrent-helper', 'nexfetch_torrent_helper.py')
  if (existsSync(python) && existsSync(script)) {
    return { command: python, args: [script] }
  }

  return null
}

export class TorrentHelperClient {
  private process: ChildProcessWithoutNullStreams | null = null
  private starting: Promise<void> | null = null
  private readonly pending = new Map<string, PendingRequest>()
  private readonly resolves = new Map<string, ResolveWaiter>()
  private readonly listeners = new Set<(event: HelperEvent) => void>()
  private disposed = false

  constructor(
    private readonly paths: TorrentHelperPaths,
    private readonly dependencies: TorrentHelperDependencyResolver,
    private readonly logger: HelperLogger,
  ) {}

  onEvent(listener: (event: HelperEvent) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async configure(settings: Settings): Promise<void> {
    await this.request(
      'session.configure',
      {
        connectionProfile: settings.torrentConnectionProfile,
        natMapping: settings.torrentNATMapping,
        downloadLimitBytesPerSecond: 0,
        uploadLimitBytesPerSecond: settings.maxUploadRateBytesPerSecond,
      },
      20_000,
      helperSessionConfigureSchema,
    )
  }

  async inspect(path: string, outputPath: string): Promise<HelperPreview> {
    return this.request('torrent.inspect', { path, outputPath }, 60_000, helperPreviewSchema)
  }

  async resolveInfoHash(
    infoHash: string,
    hashVersion: 1 | 2,
    metadataPath: string,
    signal: AbortSignal,
    onProgress?: (progress: HelperResolveProgress) => void,
    options?: { trackers?: string[]; sourceKind?: 'infohash' | 'magnet' },
  ): Promise<{ preview: HelperPreview; metadataPath: string }> {
    await this.ensureStarted()
    if (signal.aborted) throw new TorrentHelperError('CANCELLED', 'Torrent lookup cancelled.')
    const requestId = randomUUID()

    return new Promise((resolve, reject) => {
      const cleanup = (): void => {
        signal.removeEventListener('abort', onAbort)
        this.resolves.delete(requestId)
      }
      const onAbort = (): void => {
        cleanup()
        void this.request(
          'torrent.resolve_cancel',
          { requestId },
          5_000,
          helperResolveCancelSchema,
        ).catch(() => undefined)
        reject(new TorrentHelperError('CANCELLED', 'Torrent lookup cancelled.'))
      }
      signal.addEventListener('abort', onAbort, { once: true })

      this.resolves.set(requestId, {
        resolve: (value) => {
          cleanup()
          resolve(value)
        },
        reject: (error) => {
          cleanup()
          reject(error)
        },
        onProgress,
      })

      void this.request(
        'torrent.resolve_start',
        {
          requestId,
          infoHash,
          hashVersion,
          metadataPath,
          timeoutSeconds: 180,
          trackers: options?.trackers ?? [],
          sourceKind: options?.sourceKind ?? 'infohash',
        },
        15_000,
        helperResolveStartSchema,
      ).catch((error: unknown) => {
        cleanup()
        reject(error instanceof Error ? error : new Error(String(error)))
      })
    })
  }

  async add(params: {
    metadataPath: string
    savePath: string
    filePriorities: number[]
    downloadLimitBytesPerSecond: number | null
    uploadLimitBytesPerSecond: number | null
    maxConnections: number | null
    seedAfterComplete: boolean
    isPrivate: boolean
  }): Promise<HelperTorrentStatus> {
    return this.request('torrent.add', params, 60_000, helperTorrentStatusSchema)
  }

  async status(infoHash: string): Promise<HelperTorrentStatus> {
    return this.request('torrent.status', { infoHash }, 20_000, helperTorrentStatusSchema)
  }

  async pause(infoHash: string): Promise<HelperTorrentStatus> {
    return this.request('torrent.pause', { infoHash }, 20_000, helperTorrentStatusSchema)
  }

  async resume(infoHash: string): Promise<HelperTorrentStatus> {
    return this.request('torrent.resume', { infoHash }, 20_000, helperTorrentStatusSchema)
  }

  async stopSeeding(infoHash: string): Promise<HelperTorrentStatus> {
    return this.request('torrent.stop_seeding', { infoHash }, 20_000, helperTorrentStatusSchema)
  }

  async setSeedPolicy(infoHash: string, seedAfterComplete: boolean): Promise<HelperTorrentStatus> {
    return this.request(
      'torrent.set_seed_policy',
      { infoHash, seedAfterComplete },
      20_000,
      helperTorrentStatusSchema,
    )
  }

  async setLimits(
    infoHash: string,
    downloadLimitBytesPerSecond: number | null,
    uploadLimitBytesPerSecond: number | null,
    maxConnections: number | null,
  ): Promise<HelperTorrentStatus> {
    return this.request(
      'torrent.set_limits',
      { infoHash, downloadLimitBytesPerSecond, uploadLimitBytesPerSecond, maxConnections },
      20_000,
      helperTorrentStatusSchema,
    )
  }

  async setFilePriorities(
    infoHash: string,
    filePriorities: number[],
  ): Promise<HelperTorrentStatus> {
    return this.request(
      'torrent.set_file_priorities',
      { infoHash, filePriorities },
      20_000,
      helperTorrentStatusSchema,
    )
  }

  async findMorePeers(infoHash: string): Promise<HelperTorrentStatus> {
    return this.request('torrent.find_more_peers', { infoHash }, 20_000, helperTorrentStatusSchema)
  }

  async verify(infoHash: string): Promise<HelperTorrentStatus> {
    return this.request('torrent.verify', { infoHash }, 20_000, helperTorrentStatusSchema)
  }

  async remove(infoHash: string, deleteFiles: boolean): Promise<void> {
    await this.request('torrent.remove', { infoHash, deleteFiles }, 30_000, helperRemoveSchema)
  }

  async dispose(): Promise<void> {
    this.disposed = true
    if (!this.process) return
    const child = this.process
    try {
      await this.request('session.shutdown', {}, 4_000, helperShutdownSchema)
    } catch {
      // Best effort.
    }
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        child.kill()
        resolve()
      }, 2_000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
    })
    this.process = null
  }

  private async ensureStarted(): Promise<void> {
    if (this.disposed)
      throw new TorrentHelperError('TORRENT_UNAVAILABLE', 'Torrent engine stopped.')
    if (this.process) return
    if (this.starting) return this.starting

    const command = resolveTorrentHelperCommand(this.paths, this.dependencies)
    if (!command) {
      throw new TorrentHelperError(
        'TORRENT_UNAVAILABLE',
        'The torrent engine is not installed or failed integrity verification.',
      )
    }

    this.starting = new Promise<void>((resolve, reject) => {
      let settled = false
      const child = spawn(command.command, command.args, {
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        shell: false,
        env: buildRestrictedEnvironment(),
      })
      this.process = child as ChildProcessWithoutNullStreams

      const settle = (error?: Error): void => {
        if (settled) return
        settled = true
        this.starting = null
        if (error) reject(error)
        else resolve()
      }

      child.once('spawn', () => {
        this.logger.info('torrent_helper_started')
        settle()
      })
      child.once('error', (error) => {
        this.logger.error('torrent_helper_spawn_failed', { error: error.message })
        this.process = null
        settle(new TorrentHelperError('TORRENT_UNAVAILABLE', 'The torrent engine could not start.'))
      })
      child.once('exit', (code, signal) => {
        this.logger.warn('torrent_helper_exited', { code, signal })
        this.process = null
        const error = new TorrentHelperError(
          'TORRENT_UNAVAILABLE',
          'The torrent engine stopped unexpectedly.',
        )
        for (const pending of this.pending.values()) {
          clearTimeout(pending.timer)
          pending.reject(error)
        }
        this.pending.clear()
        for (const waiter of this.resolves.values()) waiter.reject(error)
        this.resolves.clear()
        settle(error)
      })

      child.stdout.setEncoding('utf8')
      const lines = createInterface({ input: child.stdout })
      lines.on('line', (line) => this.handleLine(line))

      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => {
        const message = chunk.trim()
        if (message.length > 0)
          this.logger.warn('torrent_helper_stderr', { message: message.slice(0, 500) })
      })
    })

    return this.starting
  }

  private rejectResolveFromRawData(rawData: unknown, eventName: string): void {
    this.logger.warn('torrent_helper_invalid_event', { event: eventName })
    if (typeof rawData !== 'object' || rawData === null) return
    const requestId = (rawData as { requestId?: unknown }).requestId
    if (typeof requestId !== 'string') return
    const waiter = this.resolves.get(requestId)
    if (!waiter) return
    this.resolves.delete(requestId)
    waiter.reject(
      new TorrentHelperError(
        'TORRENT_HELPER_ERROR',
        'The torrent engine returned an invalid response.',
      ),
    )
  }

  private emitHelperEvent(event: HelperEvent): void {
    for (const listener of this.listeners) listener(event)
  }

  private handleLine(line: string): void {
    let parsed: unknown
    try {
      parsed = JSON.parse(line)
    } catch {
      this.logger.warn('torrent_helper_invalid_json')
      return
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return

    const record = parsed as Record<string, unknown>
    if (typeof record.event === 'string') {
      const eventName = record.event
      const rawData = record.data
      switch (eventName) {
        case 'resolve.progress': {
          const data = helperResolveProgressSchema.safeParse(rawData)
          if (!data.success) {
            this.logger.warn('torrent_helper_invalid_event', { event: eventName })
            return
          }
          const progress: HelperResolveProgress = data.data
          this.resolves.get(progress.requestId)?.onProgress?.(progress)
          return
        }
        case 'resolve.ready': {
          const data = helperResolveReadySchema.safeParse(rawData)
          if (!data.success) {
            this.rejectResolveFromRawData(rawData, eventName)
            return
          }
          const waiter = this.resolves.get(data.data.requestId)
          if (waiter) {
            this.resolves.delete(data.data.requestId)
            waiter.resolve({
              preview: data.data.preview,
              metadataPath: data.data.metadataPath,
            })
          }
          return
        }
        case 'resolve.error':
        case 'resolve.cancelled': {
          const data = helperResolveTerminalSchema.safeParse(rawData)
          if (!data.success) {
            this.rejectResolveFromRawData(rawData, eventName)
            return
          }
          const waiter = this.resolves.get(data.data.requestId)
          if (waiter) {
            this.resolves.delete(data.data.requestId)
            waiter.reject(
              new TorrentHelperError(
                data.data.code ?? 'CANCELLED',
                data.data.message ?? 'Torrent lookup cancelled.',
              ),
            )
          }
          return
        }
        case 'torrent.update': {
          const data = helperTorrentStatusSchema.safeParse(rawData)
          if (!data.success) {
            this.logger.warn('torrent_helper_invalid_event', { event: eventName })
            return
          }
          this.emitHelperEvent({ event: eventName, data: data.data })
          return
        }
        case 'torrent.completed': {
          const data = helperTorrentCompletedSchema.safeParse(rawData)
          if (!data.success) {
            this.logger.warn('torrent_helper_invalid_event', { event: eventName })
            return
          }
          this.emitHelperEvent({ event: eventName, data: data.data })
          return
        }
        case 'torrent.error': {
          const data = helperTorrentErrorSchema.safeParse(rawData)
          if (!data.success) {
            this.logger.warn('torrent_helper_invalid_event', { event: eventName })
            return
          }
          this.emitHelperEvent({ event: eventName, data: data.data })
          return
        }
        default:
          // session.ready / helper.ready are informational and not consumed.
          return
      }
    }

    if (typeof record.id !== 'string') return
    const pending = this.pending.get(record.id)
    if (!pending) return
    this.pending.delete(record.id)
    clearTimeout(pending.timer)
    if (record.ok === true) {
      const parsedData = pending.schema.safeParse(record.data)
      if (!parsedData.success) {
        this.logger.warn('torrent_helper_invalid_response', { method: pending.method })
        pending.reject(
          new TorrentHelperError(
            'TORRENT_HELPER_ERROR',
            'The torrent engine returned an invalid response.',
          ),
        )
        return
      }
      pending.resolve(parsedData.data)
      return
    }
    if (record.ok === false) {
      const rawError = record.error
      const error =
        typeof rawError === 'object' && rawError !== null
          ? (rawError as { code?: unknown; message?: unknown })
          : {}
      pending.reject(
        new TorrentHelperError(
          typeof error.code === 'string' ? error.code : 'TORRENT_HELPER_ERROR',
          typeof error.message === 'string'
            ? error.message
            : 'The torrent engine returned an error.',
        ),
      )
      return
    }
    pending.reject(
      new TorrentHelperError(
        'TORRENT_HELPER_ERROR',
        'The torrent engine returned an invalid response.',
      ),
    )
  }

  private async request<T>(
    method: string,
    params: Record<string, unknown>,
    timeoutMs: number,
    schema: ZodType<T>,
  ): Promise<T> {
    await this.ensureStarted()
    const child = this.process
    if (!child)
      throw new TorrentHelperError('TORRENT_UNAVAILABLE', 'The torrent engine is not running.')
    const id = randomUUID()
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new TorrentHelperError('TORRENT_TIMEOUT', 'The torrent engine did not respond.'))
      }, timeoutMs)
      this.pending.set(id, {
        method,
        schema: schema as unknown as ResponseSchema,
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      })
      child.stdin.write(`${JSON.stringify({ id, method, params })}\n`)
    })
  }
}
