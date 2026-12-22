import type { DownloadJob } from '@shared/domain/job'

export interface SpeedSample {
  at: number
  download: number
  upload: number
}

export const SPEED_HISTORY_LIMIT = 180

export class SpeedHistory {
  private readonly samples: SpeedSample[] = []

  constructor(private readonly limit = SPEED_HISTORY_LIMIT) {}

  push(sample: SpeedSample): void {
    this.samples.push(sample)
    if (this.samples.length > this.limit) {
      this.samples.splice(0, this.samples.length - this.limit)
    }
  }

  list(): SpeedSample[] {
    return [...this.samples]
  }
}

const torrentHistories = new Map<string, SpeedHistory>()
const globalHistory = new SpeedHistory()

/**
 * Samples download/upload rates for every torrent job. Histories live at module
 * scope so switching tabs or selections keeps the chart data for the session.
 */
export function recordSpeedSamples(jobs: DownloadJob[], now = Date.now()): void {
  const torrentIds = new Set<string>()
  let totalDownload = 0
  let totalUpload = 0

  for (const job of jobs) {
    if (job.engineId !== 'torrent') continue
    torrentIds.add(job.id)

    const download = Math.max(0, job.progress.bytesPerSecond ?? 0)
    const upload = Math.max(
      0,
      job.details?.engineId === 'torrent' ? (job.details.uploadRateBytesPerSecond ?? 0) : 0,
    )

    let history = torrentHistories.get(job.id)
    if (!history) {
      history = new SpeedHistory()
      torrentHistories.set(job.id, history)
    }
    history.push({ at: now, download, upload })
    totalDownload += download
    totalUpload += upload
  }

  for (const jobId of [...torrentHistories.keys()]) {
    if (!torrentIds.has(jobId)) torrentHistories.delete(jobId)
  }

  globalHistory.push({ at: now, download: totalDownload, upload: totalUpload })
}

export function getTorrentSpeedHistory(jobId: string): SpeedSample[] {
  return torrentHistories.get(jobId)?.list() ?? []
}

export function getGlobalSpeedHistory(): SpeedSample[] {
  return globalHistory.list()
}

export interface SpeedSummary {
  currentDownload: number
  currentUpload: number
  peakDownload: number
  peakUpload: number
  averageDownload: number
  averageUpload: number
}

export interface SpeedAxis {
  max: number
  ticks: number[]
}

const MINIMUM_AXIS_SPEED = 1024
const AXIS_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1024] as const

/**
 * Rounds the peak up to a readable binary speed ceiling and returns three
 * evenly spaced labels: top, midpoint, and zero.
 */
export function buildSpeedAxis(peakBytesPerSecond: number): SpeedAxis {
  const peak =
    Number.isFinite(peakBytesPerSecond) && peakBytesPerSecond > 0 ? peakBytesPerSecond : 0
  const target = Math.max(peak, MINIMUM_AXIS_SPEED)

  let unit = 1
  while (target / unit >= 1024) unit *= 1024

  const scaled = target / unit
  const step = AXIS_STEPS.find((candidate) => candidate >= scaled) ?? 1024
  const max = step * unit
  return { max, ticks: [max, max / 2, 0] }
}

export function summarizeSpeed(samples: SpeedSample[]): SpeedSummary {
  if (samples.length === 0) {
    return {
      currentDownload: 0,
      currentUpload: 0,
      peakDownload: 0,
      peakUpload: 0,
      averageDownload: 0,
      averageUpload: 0,
    }
  }
  let peakDownload = 0
  let peakUpload = 0
  for (const sample of samples) {
    if (sample.download > peakDownload) peakDownload = sample.download
    if (sample.upload > peakUpload) peakUpload = sample.upload
  }
  const last = samples[samples.length - 1]
  return {
    currentDownload: last?.download ?? 0,
    currentUpload: last?.upload ?? 0,
    peakDownload,
    peakUpload,
    averageDownload:
      samples.reduce((total, sample) => total + sample.download, 0) / samples.length,
    averageUpload: samples.reduce((total, sample) => total + sample.upload, 0) / samples.length,
  }
}
