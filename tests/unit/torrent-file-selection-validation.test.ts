import { describe, expect, it } from 'vitest'
import { torrentFileSelectionRequestSchema } from '@shared/validation/jobs'

describe('torrent file selection request validation', () => {
  it('accepts a job id and one or more file indices', () => {
    expect(
      torrentFileSelectionRequestSchema.safeParse({ jobId: 'job-1', fileIndices: [0, 2] }).success,
    ).toBe(true)
  })

  it('rejects empty selections', () => {
    expect(
      torrentFileSelectionRequestSchema.safeParse({ jobId: 'job-1', fileIndices: [] }).success,
    ).toBe(false)
  })

  it('rejects invalid indices', () => {
    expect(
      torrentFileSelectionRequestSchema.safeParse({ jobId: 'job-1', fileIndices: [-1] }).success,
    ).toBe(false)
    expect(
      torrentFileSelectionRequestSchema.safeParse({ jobId: 'job-1', fileIndices: [50_001] }).success,
    ).toBe(false)
    expect(
      torrentFileSelectionRequestSchema.safeParse({ jobId: 'job-1', fileIndices: [1.5] }).success,
    ).toBe(false)
  })

  it('rejects a missing job id or unknown fields', () => {
    expect(torrentFileSelectionRequestSchema.safeParse({ fileIndices: [0] }).success).toBe(false)
    expect(
      torrentFileSelectionRequestSchema.safeParse({
        jobId: 'job-1',
        fileIndices: [0],
        destination: 'C:/downloads',
      }).success,
    ).toBe(false)
  })
})
