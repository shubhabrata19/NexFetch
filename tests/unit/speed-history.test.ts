import { describe, expect, it } from 'vitest'
import {
  SpeedHistory,
  buildSpeedAxis,
  summarizeSpeed,
} from '@renderer/features/torrent/speed-history'

describe('speed history', () => {
  it('keeps only the newest samples up to its limit', () => {
    const history = new SpeedHistory(3)
    for (let index = 0; index < 5; index += 1) {
      history.push({ at: index, download: index, upload: 0 })
    }

    expect(history.list().map((sample) => sample.download)).toEqual([2, 3, 4])
  })

  it('summarizes current, peak, and average speeds', () => {
    const summary = summarizeSpeed([
      { at: 0, download: 100, upload: 10 },
      { at: 1, download: 300, upload: 30 },
      { at: 2, download: 200, upload: 20 },
    ])

    expect(summary.currentDownload).toBe(200)
    expect(summary.currentUpload).toBe(20)
    expect(summary.peakDownload).toBe(300)
    expect(summary.peakUpload).toBe(30)
    expect(summary.averageDownload).toBe(200)
    expect(summary.averageUpload).toBe(20)
  })

  it('returns zeroed summaries without samples', () => {
    expect(summarizeSpeed([])).toEqual({
      currentDownload: 0,
      currentUpload: 0,
      peakDownload: 0,
      peakUpload: 0,
      averageDownload: 0,
      averageUpload: 0,
    })
  })
})

describe('speed axis', () => {
  it('uses a readable ceiling for the peak speed', () => {
    const mb = 1024 * 1024

    expect(buildSpeedAxis(0)).toEqual({ max: 1024, ticks: [1024, 512, 0] })
    expect(buildSpeedAxis(700 * 1024)).toEqual({
      max: mb,
      ticks: [mb, 512 * 1024, 0],
    })
    expect(buildSpeedAxis(1.2 * mb)).toEqual({ max: 2 * mb, ticks: [2 * mb, mb, 0] })
    expect(buildSpeedAxis(3 * mb)).toEqual({ max: 5 * mb, ticks: [5 * mb, 2.5 * mb, 0] })
    expect(buildSpeedAxis(12 * mb)).toEqual({ max: 20 * mb, ticks: [20 * mb, 10 * mb, 0] })
  })

  it('covers the peak with descending ticks ending at zero', () => {
    for (const peak of [1, 800, 1024, 1536, 768 * 1024, 7.2 * 1024 * 1024]) {
      const axis = buildSpeedAxis(peak)
      expect(axis.max).toBeGreaterThanOrEqual(peak)
      expect(axis.ticks[0]).toBe(axis.max)
      expect(axis.ticks[1]).toBe(axis.max / 2)
      expect(axis.ticks[2]).toBe(0)
    }
  })

  it('ignores invalid peaks', () => {
    expect(buildSpeedAxis(Number.NaN)).toEqual({ max: 1024, ticks: [1024, 512, 0] })
    expect(buildSpeedAxis(-5000)).toEqual({ max: 1024, ticks: [1024, 512, 0] })
  })
})
