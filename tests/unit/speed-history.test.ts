import { describe, expect, it } from 'vitest'
import { SpeedHistory, summarizeSpeed } from '@renderer/features/torrent/speed-history'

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
