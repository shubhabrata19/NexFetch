import { afterEach, describe, expect, it } from 'vitest'
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pruneRetainedArtifacts } from '@main/storage/artifact-retention'

const directories: string[] = []

function createDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'nexfetch-retention-'))
  directories.push(directory)
  return directory
}

function createFile(directory: string, name: string, ageMs: number): string {
  const path = join(directory, name)
  writeFileSync(path, 'artifact')
  const time = new Date(Date.now() - ageMs)
  utimesSync(path, time, time)
  return path
}

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
})

describe('artifact retention', () => {
  const hour = 60 * 60 * 1000
  const day = 24 * hour

  it('prunes old artifacts while keeping the newest copy of each kind', () => {
    const directory = createDirectory()
    const corruptOld = createFile(directory, 'nexfetch.sqlite.corrupt-1', 2 * day)
    const corruptNewer = createFile(directory, 'nexfetch.sqlite.corrupt-2', 1.5 * day)
    const migratedOld = createFile(directory, 'jobs.json.migrated-1', 2 * day)
    const migratedNewest = createFile(directory, 'jobs.json.migrated-2', 0)
    const migratedRecent = createFile(directory, 'jobs.json.migrated-3', hour)
    const backupOnly = createFile(directory, 'nexfetch.sqlite.backup-v1-1', 5 * day)
    const unrelated = createFile(directory, 'notes.txt', 30 * day)
    const database = createFile(directory, 'nexfetch.sqlite', 30 * day)

    const result = pruneRetainedArtifacts({
      directory,
      baseFileNames: ['nexfetch.sqlite', 'jobs.json', 'settings.json'],
      maxAgeMs: day,
      keepNewest: 1,
    })

    expect(result.removed).toBe(2)
    expect(existsSync(corruptOld)).toBe(false)
    expect(existsSync(corruptNewer)).toBe(true)
    expect(existsSync(migratedOld)).toBe(false)
    expect(existsSync(migratedNewest)).toBe(true)
    expect(existsSync(migratedRecent)).toBe(true)
    expect(existsSync(backupOnly)).toBe(true)
    expect(existsSync(unrelated)).toBe(true)
    expect(existsSync(database)).toBe(true)
  })

  it('does not fail when the directory is missing', () => {
    expect(
      pruneRetainedArtifacts({
        directory: join(tmpdir(), 'nexfetch-retention-missing-directory'),
        baseFileNames: ['nexfetch.sqlite'],
      }),
    ).toEqual({ removed: 0 })
  })
})
