import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

interface PrepareResult {
  manifest: {
    platforms: Record<string, Record<string, { sha256: string | null }>>
  }
  outputPath: string
}

interface BeforePackModule {
  preparePackagedManifest(options?: {
    manifestPath?: string
    outputPath?: string
    platform?: string
    bundledRoot?: string
    logger?: { log: (...args: unknown[]) => void; warn: (...args: unknown[]) => void }
  }): Promise<PrepareResult>
}

const require = createRequire(import.meta.url)
const { preparePackagedManifest } = require('../../scripts/before-pack.cjs') as BeforePackModule

const directories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'nexfetch-pack-'))
  directories.push(directory)
  return directory
}

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
})

describe('packaged binaries manifest preparation', () => {
  it('pins a locally built helper and keeps existing hashes', async () => {
    const root = temporaryDirectory()
    const bundledRoot = join(root, 'resources')
    const binDirectory = join(bundledRoot, 'bin', 'win32-x64')
    mkdirSync(binDirectory, { recursive: true })
    const helperContent = 'locally built torrent helper binary'
    writeFileSync(join(binDirectory, 'nexfetch-torrent-helper.exe'), helperContent)
    const helperSha = createHash('sha256').update(helperContent).digest('hex')
    const manifestPath = join(root, 'source-manifest.json')
    const outputPath = join(root, 'build', 'binaries.manifest.json')
    writeFileSync(
      manifestPath,
      JSON.stringify({
        schemaVersion: 1,
        platforms: {
          'win32-x64': {
            'yt-dlp': { file: 'yt-dlp.exe', sha256: 'a'.repeat(64) },
            'torrent-helper': { file: 'nexfetch-torrent-helper.exe', sha256: null },
          },
        },
      }),
    )

    const result = await preparePackagedManifest({
      manifestPath,
      outputPath,
      platform: 'win32-x64',
      bundledRoot,
      logger: { log: vi.fn(), warn: vi.fn() },
    })

    const written = JSON.parse(readFileSync(outputPath, 'utf8')) as PrepareResult['manifest']
    expect(written.platforms['win32-x64']?.['torrent-helper']?.sha256).toBe(helperSha)
    expect(written.platforms['win32-x64']?.['yt-dlp']?.sha256).toBe('a'.repeat(64))
    expect(result.outputPath).toBe(outputPath)
    // The source manifest must remain untouched.
    const source = JSON.parse(readFileSync(manifestPath, 'utf8')) as PrepareResult['manifest']
    expect(source.platforms['win32-x64']?.['torrent-helper']?.sha256).toBeNull()
  })

  it('leaves missing build artifacts unpinned and warns', async () => {
    const root = temporaryDirectory()
    const manifestPath = join(root, 'source-manifest.json')
    const outputPath = join(root, 'build', 'binaries.manifest.json')
    writeFileSync(
      manifestPath,
      JSON.stringify({
        schemaVersion: 1,
        platforms: {
          'win32-x64': {
            'torrent-helper': { file: 'nexfetch-torrent-helper.exe', sha256: null },
          },
        },
      }),
    )
    const warn = vi.fn()

    await preparePackagedManifest({
      manifestPath,
      outputPath,
      platform: 'win32-x64',
      bundledRoot: join(root, 'resources'),
      logger: { log: vi.fn(), warn },
    })

    const written = JSON.parse(readFileSync(outputPath, 'utf8')) as PrepareResult['manifest']
    expect(written.platforms['win32-x64']?.['torrent-helper']?.sha256).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it('rejects an invalid manifest shape', async () => {
    const root = temporaryDirectory()
    const manifestPath = join(root, 'source-manifest.json')
    writeFileSync(manifestPath, JSON.stringify({ schemaVersion: 2 }))

    await expect(
      preparePackagedManifest({
        manifestPath,
        outputPath: join(root, 'out.json'),
        platform: 'win32-x64',
        bundledRoot: root,
        logger: { log: vi.fn(), warn: vi.fn() },
      }),
    ).rejects.toThrow(/Invalid binaries manifest/)
  })
})
