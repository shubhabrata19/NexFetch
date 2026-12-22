import { afterEach, describe, expect, it, vi } from 'vitest'
import { createHash } from 'node:crypto'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DependencyService } from '@main/services/dependency-service'
import {
  TorrentHelperClient,
  resolveTorrentHelperCommand,
} from '@main/engines/torrent/helper-client'

const spawnMock = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>
  return { ...actual, spawn: spawnMock }
})

const platformKey = `${process.platform}-${process.arch}`
const temporaryDirectories: string[] = []

const logger = {
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
}

function createRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'nexfetch-helper-client-'))
  temporaryDirectories.push(root)
  return root
}

function helperFileName(): string {
  return process.platform === 'win32' ? 'nexfetch-torrent-helper.exe' : 'nexfetch-torrent-helper'
}

function writeHelper(root: string, content: string): string {
  const path = join(root, 'bin', platformKey, helperFileName())
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, content)
  if (process.platform !== 'win32') chmodSync(path, 0o755)
  return path
}

function writeManifest(root: string, artifacts: Record<string, unknown>): void {
  writeFileSync(
    join(root, 'binaries.manifest.json'),
    JSON.stringify({ schemaVersion: 1, platforms: { [platformKey]: artifacts } }, null, 2),
  )
}

function sha256(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function services(root: string): {
  packaged: DependencyService
  development: DependencyService
  missing: { resolveExecutable: () => null }
} {
  return {
    packaged: new DependencyService({
      bundledRoot: root,
      allowEnvOverrides: false,
      requirePinnedBinaries: true,
    }),
    development: new DependencyService({
      bundledRoot: root,
      allowEnvOverrides: true,
      requirePinnedBinaries: false,
    }),
    missing: { resolveExecutable: () => null },
  }
}

afterEach(() => {
  spawnMock.mockReset()
  while (temporaryDirectories.length > 0) {
    const directory = temporaryDirectories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
})

describe('torrent helper resolution', () => {
  it('resolves a packaged helper whose SHA-256 matches the manifest', async () => {
    const root = createRoot()
    const content = 'pinned torrent helper'
    const helperPath = writeHelper(root, content)
    writeManifest(root, {
      'torrent-helper': { file: helperFileName(), sha256: sha256(content) },
    })
    const { packaged } = services(root)
    await packaged.verifyIntegrity()

    expect(resolveTorrentHelperCommand({ isPackaged: true, projectRoot: root }, packaged)).toEqual({
      command: helperPath,
      args: [],
    })
  })

  it('refuses a packaged helper whose SHA-256 does not match the manifest', async () => {
    const root = createRoot()
    writeHelper(root, 'tampered helper')
    writeManifest(root, {
      'torrent-helper': { file: helperFileName(), sha256: sha256('expected helper') },
    })
    const { packaged } = services(root)
    await packaged.verifyIntegrity()

    expect(
      resolveTorrentHelperCommand({ isPackaged: true, projectRoot: root }, packaged),
    ).toBeNull()
  })

  it('refuses an unpinned packaged helper', async () => {
    const root = createRoot()
    writeHelper(root, 'locally built helper')
    writeManifest(root, {
      'torrent-helper': { file: helperFileName(), sha256: null },
    })
    const { packaged } = services(root)
    await packaged.verifyIntegrity()

    expect(
      resolveTorrentHelperCommand({ isPackaged: true, projectRoot: root }, packaged),
    ).toBeNull()
  })

  it('refuses a packaged helper when the manifest is missing', () => {
    const root = createRoot()
    writeHelper(root, 'helper without manifest')
    const { packaged } = services(root)

    expect(
      resolveTorrentHelperCommand({ isPackaged: true, projectRoot: root }, packaged),
    ).toBeNull()
  })

  it('allows an explicit environment override only in development', () => {
    const root = createRoot()
    const overridePath = join(root, 'custom-helper.exe')
    writeFileSync(overridePath, 'override helper')
    if (process.platform !== 'win32') chmodSync(overridePath, 0o755)
    const { development } = services(root)
    const previous = process.env.NXF_TORRENT_HELPER_PATH
    process.env.NXF_TORRENT_HELPER_PATH = overridePath
    try {
      expect(
        resolveTorrentHelperCommand({ isPackaged: false, projectRoot: root }, development),
      ).toEqual({ command: overridePath, args: [] })
    } finally {
      if (previous === undefined) delete process.env.NXF_TORRENT_HELPER_PATH
      else process.env.NXF_TORRENT_HELPER_PATH = previous
    }
  })

  it('keeps the Python fallback in development but never in packaged builds', () => {
    const root = createRoot()
    const python =
      process.platform === 'win32'
        ? join(root, '.venv-torrent-helper', 'Scripts', 'python.exe')
        : join(root, '.venv-torrent-helper', 'bin', 'python')
    const script = join(root, 'tools', 'torrent-helper', 'nexfetch_torrent_helper.py')
    mkdirSync(dirname(python), { recursive: true })
    mkdirSync(dirname(script), { recursive: true })
    writeFileSync(python, 'python')
    writeFileSync(script, 'helper')
    if (process.platform !== 'win32') chmodSync(python, 0o755)
    const { missing } = services(root)

    expect(resolveTorrentHelperCommand({ isPackaged: false, projectRoot: root }, missing)).toEqual({
      command: python,
      args: [script],
    })
    expect(resolveTorrentHelperCommand({ isPackaged: true, projectRoot: root }, missing)).toBeNull()
  })

  it('fails closed without spawning when the packaged helper is tampered', async () => {
    const root = createRoot()
    writeHelper(root, 'tampered helper')
    writeManifest(root, {
      'torrent-helper': { file: helperFileName(), sha256: sha256('expected helper') },
    })
    const { packaged } = services(root)
    await packaged.verifyIntegrity()

    const client = new TorrentHelperClient(
      { isPackaged: true, projectRoot: root },
      packaged,
      logger,
    )

    await expect(client.configure({} as never)).rejects.toMatchObject({
      code: 'TORRENT_UNAVAILABLE',
    })
    expect(spawnMock).not.toHaveBeenCalled()
  })
})
