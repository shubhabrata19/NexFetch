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

interface PrepareOptions {
  manifestPath?: string
  outputPath?: string
  platform?: string
  bundledRoot?: string
  stampPath?: string
  requirementsPath?: string
  logger?: { log: (...args: unknown[]) => void; warn: (...args: unknown[]) => void }
}

interface BeforePackModule {
  preparePackagedManifest(options?: PrepareOptions): Promise<PrepareResult>
}

const require = createRequire(import.meta.url)
const { preparePackagedManifest } = require('../../scripts/before-pack.cjs') as BeforePackModule

const directories: string[] = []

function temporaryDirectory(): string {
  const directory = mkdtempSync(join(tmpdir(), 'nexfetch-pack-'))
  directories.push(directory)
  return directory
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

interface Fixture {
  root: string
  bundledRoot: string
  manifestPath: string
  outputPath: string
  stampPath: string
  requirementsPath: string
  helperContent: string
  helperSha: string
  requirementsContent: string
}

function createFixture(): Fixture {
  const root = temporaryDirectory()
  const bundledRoot = join(root, 'resources')
  const binDirectory = join(bundledRoot, 'bin', 'win32-x64')
  mkdirSync(binDirectory, { recursive: true })
  const helperContent = 'locally built torrent helper binary'
  const helperFile = join(binDirectory, 'nexfetch-torrent-helper.exe')
  writeFileSync(helperFile, helperContent)
  const helperSha = sha256(helperContent)
  const requirementsContent = 'libtorrent==2.1.1 --hash=sha256:' + 'a'.repeat(64)
  const requirementsPath = join(root, 'requirements.txt')
  writeFileSync(requirementsPath, requirementsContent)
  const manifestPath = join(root, 'source-manifest.json')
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
  const stampPath = join(root, 'build', 'torrent-helper-build.json')
  mkdirSync(join(root, 'build'), { recursive: true })
  writeFileSync(
    stampPath,
    JSON.stringify({
      schemaVersion: 1,
      file: 'nexfetch-torrent-helper.exe',
      sha256: helperSha,
      requirementsSha256: sha256(requirementsContent),
      builtAt: new Date().toISOString(),
    }),
  )
  return {
    root,
    bundledRoot,
    manifestPath,
    outputPath: join(root, 'build', 'binaries.manifest.json'),
    stampPath,
    requirementsPath,
    helperContent,
    helperSha,
    requirementsContent,
  }
}

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
})

describe('packaged binaries manifest preparation', () => {
  it('pins a freshly built helper and keeps existing hashes', async () => {
    const fixture = createFixture()

    const result = await preparePackagedManifest({
      manifestPath: fixture.manifestPath,
      outputPath: fixture.outputPath,
      platform: 'win32-x64',
      bundledRoot: fixture.bundledRoot,
      stampPath: fixture.stampPath,
      requirementsPath: fixture.requirementsPath,
      logger: { log: vi.fn(), warn: vi.fn() },
    })

    const written = JSON.parse(
      readFileSync(fixture.outputPath, 'utf8'),
    ) as PrepareResult['manifest']
    expect(written.platforms['win32-x64']?.['torrent-helper']?.sha256).toBe(fixture.helperSha)
    expect(written.platforms['win32-x64']?.['yt-dlp']?.sha256).toBe('a'.repeat(64))
    expect(result.outputPath).toBe(fixture.outputPath)
    // The source manifest must remain untouched.
    const source = JSON.parse(
      readFileSync(fixture.manifestPath, 'utf8'),
    ) as PrepareResult['manifest']
    expect(source.platforms['win32-x64']?.['torrent-helper']?.sha256).toBeNull()
  })

  it('rejects pinning an existing helper without a verified build stamp', async () => {
    const fixture = createFixture()
    rmSync(fixture.stampPath, { force: true })

    await expect(
      preparePackagedManifest({
        manifestPath: fixture.manifestPath,
        outputPath: fixture.outputPath,
        platform: 'win32-x64',
        bundledRoot: fixture.bundledRoot,
        stampPath: fixture.stampPath,
        requirementsPath: fixture.requirementsPath,
        logger: { log: vi.fn(), warn: vi.fn() },
      }),
    ).rejects.toThrow(/no valid build stamp/)
  })

  it('rejects a helper whose contents do not match its build stamp', async () => {
    const fixture = createFixture()
    writeFileSync(
      fixture.stampPath,
      JSON.stringify({
        schemaVersion: 1,
        file: 'nexfetch-torrent-helper.exe',
        sha256: sha256('different helper contents'),
        requirementsSha256: sha256(fixture.requirementsContent),
        builtAt: new Date().toISOString(),
      }),
    )

    await expect(
      preparePackagedManifest({
        manifestPath: fixture.manifestPath,
        outputPath: fixture.outputPath,
        platform: 'win32-x64',
        bundledRoot: fixture.bundledRoot,
        stampPath: fixture.stampPath,
        requirementsPath: fixture.requirementsPath,
        logger: { log: vi.fn(), warn: vi.fn() },
      }),
    ).rejects.toThrow(/does not match its build stamp/)
  })

  it('rejects a helper built from a stale requirements lock', async () => {
    const fixture = createFixture()
    writeFileSync(
      fixture.stampPath,
      JSON.stringify({
        schemaVersion: 1,
        file: 'nexfetch-torrent-helper.exe',
        sha256: fixture.helperSha,
        requirementsSha256: sha256('old requirements lock'),
        builtAt: new Date().toISOString(),
      }),
    )

    await expect(
      preparePackagedManifest({
        manifestPath: fixture.manifestPath,
        outputPath: fixture.outputPath,
        platform: 'win32-x64',
        bundledRoot: fixture.bundledRoot,
        stampPath: fixture.stampPath,
        requirementsPath: fixture.requirementsPath,
        logger: { log: vi.fn(), warn: vi.fn() },
      }),
    ).rejects.toThrow(/different requirements lock/)
  })

  it('rejects a malformed build stamp', async () => {
    const fixture = createFixture()
    writeFileSync(
      fixture.stampPath,
      JSON.stringify({
        schemaVersion: 1,
        file: 'nexfetch-torrent-helper.exe',
        sha256: 'not-a-sha',
        requirementsSha256: sha256(fixture.requirementsContent),
      }),
    )

    await expect(
      preparePackagedManifest({
        manifestPath: fixture.manifestPath,
        outputPath: fixture.outputPath,
        platform: 'win32-x64',
        bundledRoot: fixture.bundledRoot,
        stampPath: fixture.stampPath,
        requirementsPath: fixture.requirementsPath,
        logger: { log: vi.fn(), warn: vi.fn() },
      }),
    ).rejects.toThrow(/build stamp is malformed/)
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
