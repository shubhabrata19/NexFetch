import type { DownloadJob } from '@shared/domain/job'
import type { TorrentJobDetails } from '@shared/domain/torrent'
import { formatBytes, formatEta, formatSpeed } from '../../lib/format'

export type TorrentCardProgressKind = 'determinate' | 'indeterminate' | 'none'
export type TorrentCardTone = 'accent' | 'success' | 'danger' | 'neutral'
export type TorrentCardToggle = 'pause' | 'resume' | null
export type TorrentCardCloseAction = 'remove' | 'cancel-lookup' | 'discard-setup'

export interface TorrentCardProgress {
  kind: TorrentCardProgressKind
  percent: number | null
  tone: TorrentCardTone
}

export interface TorrentCardContext {
  left: string
  right?: string
}

export interface TorrentCardMetric {
  label: string
  value: string
  title?: string
}

export interface TorrentCardNote {
  text: string
  tone: 'danger' | 'muted'
}

export interface TorrentCardModel {
  progress: TorrentCardProgress
  context: TorrentCardContext | null
  metrics: TorrentCardMetric[]
  note: TorrentCardNote | null
  toggle: TorrentCardToggle
  close: TorrentCardCloseAction
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function clampPercent(value: number | null | undefined): number | null {
  const finite = finiteOrNull(value)
  if (finite === null) return null
  return Math.min(100, Math.max(0, finite))
}

function formatSpeedOrDash(value: number | null | undefined): string {
  return formatSpeed(value ?? null)
}

function formatEtaOrDash(seconds: number | null): string {
  if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return '—'
  return formatEta(seconds)
}

function formatElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  const minutes = Math.floor(seconds / 60)
  return minutes > 0 ? `${minutes}m ${seconds % 60}s` : `${seconds}s`
}

function totalBytesFor(job: DownloadJob, details: TorrentJobDetails | null): number | null {
  const fromJob = finiteOrNull(job.progress.totalBytes)
  const fileTotal =
    details && details.files.length > 0
      ? details.files.reduce((sum, file) => sum + Math.max(0, file.sizeBytes), 0)
      : null

  if (fromJob !== null && fromJob > 0) return fromJob
  return fileTotal ?? fromJob
}

function fileCountFor(job: DownloadJob, details: TorrentJobDetails | null): number | null {
  if (details && details.files.length > 0) return details.files.length
  if (job.output && job.output.files.length > 0) return job.output.files.length
  return null
}

function filesLabel(count: number | null): string | null {
  if (count === null) return null
  return `${count} ${count === 1 ? 'file' : 'files'}`
}

function downloadedOfTotal(job: DownloadJob, details: TorrentJobDetails | null): string {
  const downloaded = finiteOrNull(job.progress.downloadedBytes)
  const total = totalBytesFor(job, details)

  if (downloaded !== null && total !== null) {
    return `${formatBytes(downloaded)} of ${formatBytes(total)}`
  }
  if (total !== null) return formatBytes(total)
  if (downloaded !== null) return formatBytes(downloaded)
  return '—'
}

function uploadedText(details: TorrentJobDetails | null): string {
  const uploaded = finiteOrNull(details?.uploadedBytes)
  return uploaded !== null ? formatBytes(uploaded) : '—'
}

function ratioText(details: TorrentJobDetails | null): string {
  const ratio = finiteOrNull(details?.ratio)
  return ratio !== null ? ratio.toFixed(2) : '—'
}

function hashVersionText(job: DownloadJob, details: TorrentJobDetails | null): string {
  const version =
    details?.hashVersion ?? (job.source.kind === 'torrent' ? job.source.hashVersion : null)
  return version === null ? '—' : `v${version}`
}

function lookupFailureReason(job: DownloadJob): string {
  if (job.status === 'cancelled') return 'Lookup cancelled'
  if (job.error?.code === 'TORRENT_NO_PEERS') return 'No metadata found'
  return 'Lookup failed'
}

/**
 * Builds the display model for a torrent queue card. Seed and peer counts are
 * intentionally excluded; the card focuses on progress, speed, ETA, and state.
 */
export function buildTorrentCardModel(
  job: DownloadJob,
  details: TorrentJobDetails | null,
): TorrentCardModel {
  const status = job.status
  const lookup = details?.lookup

  if (status === 'metadata') {
    const waiting = lookup?.phase === 'queued'
    return {
      progress: { kind: 'indeterminate', percent: null, tone: 'accent' },
      context: {
        left: waiting ? 'Waiting for a lookup slot' : 'Finding metadata on DHT',
        right: `DHT ${lookup?.dhtNodes ?? '—'} nodes`,
      },
      metrics: [
        { label: 'Elapsed', value: formatElapsed(lookup?.elapsedMs ?? 0) },
        { label: 'Hash version', value: hashVersionText(job, details) },
      ],
      note: null,
      toggle: null,
      close: 'cancel-lookup',
    }
  }

  if ((status === 'failed' || status === 'cancelled') && lookup) {
    return {
      progress: { kind: 'none', percent: null, tone: 'neutral' },
      context: {
        left: lookupFailureReason(job),
        right: `DHT ${lookup.dhtNodes ?? '—'} nodes`,
      },
      metrics: [],
      note: null,
      toggle: null,
      close: 'remove',
    }
  }

  if (status === 'setup') {
    const total = totalBytesFor(job, details)
    const count = fileCountFor(job, details)
    return {
      progress: { kind: 'none', percent: null, tone: 'neutral' },
      context: {
        left: 'Ready to start',
        right: details ? (details.isPrivate ? 'Private' : 'Public') : undefined,
      },
      metrics: [
        { label: 'Size', value: total !== null ? formatBytes(total) : '—' },
        { label: 'Files', value: count !== null ? String(count) : '—' },
      ],
      note: null,
      toggle: null,
      close: 'discard-setup',
    }
  }

  if (status === 'seeding') {
    return {
      progress: {
        kind: 'determinate',
        percent: clampPercent(job.progress.percent) ?? 100,
        tone: 'success',
      },
      context: {
        left: `Uploaded ${uploadedText(details)}`,
        right: `Ratio ${ratioText(details)}`,
      },
      metrics: [
        { label: 'Upload', value: formatSpeedOrDash(details?.uploadRateBytesPerSecond) },
        { label: 'Download', value: formatSpeedOrDash(job.progress.bytesPerSecond) },
      ],
      note: null,
      toggle: 'pause',
      close: 'remove',
    }
  }

  if (status === 'completed') {
    const total = totalBytesFor(job, details)
    const files = filesLabel(fileCountFor(job, details))
    const summary = [total !== null ? formatBytes(total) : null, files].filter(
      (part): part is string => part !== null,
    )

    return {
      progress: { kind: 'determinate', percent: 100, tone: 'success' },
      context: { left: summary.length > 0 ? summary.join(' · ') : 'Completed' },
      metrics: [
        { label: 'Uploaded', value: uploadedText(details) },
        { label: 'Ratio', value: ratioText(details) },
      ],
      note: null,
      toggle: null,
      close: 'remove',
    }
  }

  if (status === 'failed' || status === 'cancelled') {
    const percent = clampPercent(job.progress.percent)
    return {
      progress: {
        kind: percent === null ? 'none' : 'determinate',
        percent,
        tone: status === 'failed' ? 'danger' : 'neutral',
      },
      context: { left: downloadedOfTotal(job, details) },
      metrics: [],
      note: {
        text:
          job.error?.message ??
          (status === 'failed' ? 'Download failed.' : 'Torrent was cancelled.'),
        tone: status === 'failed' ? 'danger' : 'muted',
      },
      toggle: null,
      close: 'remove',
    }
  }

  const percent = clampPercent(job.progress.percent)
  const kind: TorrentCardProgressKind =
    percent !== null
      ? 'determinate'
      : status === 'paused' || status === 'cancelling'
        ? 'none'
        : 'indeterminate'
  const tone: TorrentCardTone =
    status === 'paused' || status === 'queued' || status === 'cancelling' ? 'neutral' : 'accent'
  const toggle: TorrentCardToggle =
    status === 'paused'
      ? 'resume'
      : status === 'queued' || status === 'resolving' || status === 'downloading'
        ? 'pause'
        : null

  return {
    progress: { kind, percent, tone },
    context: {
      left: downloadedOfTotal(job, details),
      right: `ETA ${formatEtaOrDash(job.progress.etaSeconds)}`,
    },
    metrics: [
      { label: 'Download', value: formatSpeedOrDash(job.progress.bytesPerSecond) },
      { label: 'Upload', value: formatSpeedOrDash(details?.uploadRateBytesPerSecond) },
    ],
    note: null,
    toggle,
    close: 'remove',
  }
}
