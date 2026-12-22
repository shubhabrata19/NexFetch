import { describe, expect, it } from 'vitest'
import {
  torrentFilePriorityRequestSchema,
  torrentSetupUpdateSchema,
} from '@shared/validation/jobs'

describe('torrent file priority request validation', () => {
  it('accepts a job id and known priority values', () => {
    expect(
      torrentFilePriorityRequestSchema.safeParse({
        jobId: 'job-1',
        filePriorities: [0, 1, 4, 7],
      }).success,
    ).toBe(true)
  })

  it('rejects empty priority lists', () => {
    expect(
      torrentFilePriorityRequestSchema.safeParse({ jobId: 'job-1', filePriorities: [] }).success,
    ).toBe(false)
  })

  it('rejects priority values outside the supported set', () => {
    for (const value of [2, 3, 5, 6, -1, 8]) {
      expect(
        torrentFilePriorityRequestSchema.safeParse({
          jobId: 'job-1',
          filePriorities: [value],
        }).success,
      ).toBe(false)
    }
  })

  it('rejects a missing job id or unknown fields', () => {
    expect(torrentFilePriorityRequestSchema.safeParse({ filePriorities: [4] }).success).toBe(false)
    expect(
      torrentFilePriorityRequestSchema.safeParse({
        jobId: 'job-1',
        filePriorities: [4],
        destination: 'C:/downloads',
      }).success,
    ).toBe(false)
  })

  it('accepts setup updates with priorities and rejects legacy index payloads', () => {
    const setup = {
      jobId: 'job-1',
      destination: 'C:/downloads',
      filePriorities: [0, 4, 7],
      downloadLimitBytesPerSecond: null,
      uploadLimitBytesPerSecond: null,
      maxConnections: null,
      seedAfterComplete: false,
    }
    expect(torrentSetupUpdateSchema.safeParse(setup).success).toBe(true)
    expect(
      torrentSetupUpdateSchema.safeParse({
        ...setup,
        filePriorities: undefined,
        fileIndices: [0, 1, 2],
      }).success,
    ).toBe(false)
  })
})
