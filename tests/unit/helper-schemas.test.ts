import { describe, expect, it } from 'vitest'
import {
  helperPreviewSchema,
  helperResolveReadySchema,
  helperTorrentCompletedSchema,
  helperTorrentStatusSchema,
} from '@main/engines/torrent/helper-schemas'
import { buildRestrictedEnvironment } from '@main/services/process-runner'

const file = {
  index: 0,
  path: 'Sintel/a.mkv',
  name: 'a.mkv',
  sizeBytes: 1234,
  selected: true,
  priority: 4,
  executable: false,
  downloadedBytes: 100,
}

const tracker = {
  url: 'udp://tracker.example.com:1337/announce',
  tier: 0,
  status: 'unknown',
  message: null,
  seeds: null,
  peers: null,
  nextAnnounceSeconds: null,
}

const discovery = {
  dht: true,
  pex: true,
  lsd: true,
  natMapping: false,
  natStatus: null,
  listenPort: 51413,
  incomingConnections: false,
  dhtNodes: 10,
  webSeeds: 'disabled',
}

const peer = {
  address: '203.0.113.10',
  client: 'qBittorrent 5.0',
  progress: 0.5,
  downloadRateBytesPerSecond: 1024,
  uploadRateBytesPerSecond: 0,
  seed: false,
  flags: 'utp_socket',
}

const statusPayload = {
  id: 'a'.repeat(40),
  title: 'Sintel',
  state: 'downloading',
  progress: 0.5,
  downloadedBytes: 100,
  totalBytes: 200,
  downloadRateBytesPerSecond: 1024,
  uploadRateBytesPerSecond: 0,
  etaSeconds: 10,
  uploadedBytes: 0,
  ratio: null,
  seedsConnected: 1,
  seedsAvailable: 2,
  peersConnected: 3,
  peersAvailable: 4,
  isPrivate: false,
  infoHash: 'a'.repeat(40),
  hashVersion: 1,
  files: [file],
  trackers: [tracker],
  peers: [peer],
  downloadLimitBytesPerSecond: null,
  uploadLimitBytesPerSecond: null,
  maxConnections: null,
  seedAfterComplete: false,
  discovery,
  error: null,
}

const previewPayload = {
  title: 'Sintel',
  totalBytes: 1234,
  files: [file],
  fileCount: 1,
  infoHash: 'a'.repeat(40),
  hashVersion: 1,
  isPrivate: false,
  trackers: [tracker],
  sourceKind: 'file',
  createdAt: null,
  createdBy: 'test',
  comment: null,
  webSeedCount: 0,
  metadataPath: '/tmp/metadata.torrent',
}

describe('torrent helper schemas', () => {
  it('accepts valid helper responses and events', () => {
    expect(helperTorrentStatusSchema.parse(statusPayload)).toMatchObject({
      id: statusPayload.id,
      files: [{ path: 'Sintel/a.mkv' }],
    })
    expect(helperPreviewSchema.parse(previewPayload)).toMatchObject({ fileCount: 1 })
    expect(
      helperResolveReadySchema.parse({
        requestId: 'req-1',
        preview: previewPayload,
        metadataPath: '/tmp/metadata.torrent',
      }),
    ).toMatchObject({ requestId: 'req-1' })
    expect(
      helperTorrentCompletedSchema.parse({
        id: statusPayload.id,
        seeding: false,
        stopped: true,
        status: statusPayload,
      }),
    ).toMatchObject({ id: statusPayload.id })
  })

  it('rejects malformed status payloads', () => {
    expect(
      helperTorrentStatusSchema.safeParse({ ...statusPayload, hashVersion: 3 }).success,
    ).toBe(false)
    expect(
      helperTorrentStatusSchema.safeParse({ ...statusPayload, files: 'not-an-array' }).success,
    ).toBe(false)
    expect(
      helperTorrentStatusSchema.safeParse({
        ...statusPayload,
        files: [{ ...file, priority: 5 }],
      }).success,
    ).toBe(false)
    expect(
      helperTorrentStatusSchema.safeParse({ ...statusPayload, discovery: { dht: true } }).success,
    ).toBe(false)
    expect(helperTorrentStatusSchema.safeParse(null).success).toBe(false)
  })

  it('rejects preview payloads with unsafe or malformed shapes', () => {
    expect(helperPreviewSchema.safeParse({ ...previewPayload, files: [null] }).success).toBe(false)
    expect(
      helperPreviewSchema.safeParse({ ...previewPayload, sourceKind: 'unknown' }).success,
    ).toBe(false)
    expect(
      helperPreviewSchema.safeParse({ ...previewPayload, title: undefined }).success,
    ).toBe(false)
  })
})

describe('restricted child environment', () => {
  it('keeps allowlisted variables and drops secrets', () => {
    const environment = buildRestrictedEnvironment(undefined, {
      Path: 'C:\\Windows',
      SystemRoot: 'C:\\Windows',
      TEMP: 'C:\\Temp',
      HTTP_PROXY: 'http://proxy.example:8080',
      GITHUB_TOKEN: 'secret-token',
      AWS_SECRET_ACCESS_KEY: 'secret-key',
      NXF_TORRENT_HELPER_PATH: 'C:\\evil\\helper.exe',
    })

    expect(environment.Path).toBe('C:\\Windows')
    expect(environment.SystemRoot).toBe('C:\\Windows')
    expect(environment.TEMP).toBe('C:\\Temp')
    expect(environment.HTTP_PROXY).toBe('http://proxy.example:8080')
    expect(environment.GITHUB_TOKEN).toBeUndefined()
    expect(environment.AWS_SECRET_ACCESS_KEY).toBeUndefined()
    expect(environment.NXF_TORRENT_HELPER_PATH).toBeUndefined()
  })
})
