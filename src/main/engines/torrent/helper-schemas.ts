import { z } from 'zod'

/**
 * Runtime schemas for every JSON payload the torrent helper may send. The
 * Electron main process treats the helper's stdout as a trust boundary, so
 * responses and events are validated instead of cast.
 */

const prioritySchema = z.union([z.literal(0), z.literal(1), z.literal(4), z.literal(7)])

const torrentFileSchema = z.object({
  index: z.number().int().nonnegative(),
  path: z.string(),
  name: z.string(),
  sizeBytes: z.number(),
  selected: z.boolean(),
  priority: prioritySchema,
  executable: z.boolean(),
  downloadedBytes: z.number().nullable(),
})

const trackerSchema = z.object({
  url: z.string(),
  tier: z.number(),
  status: z.enum(['working', 'error', 'unknown']),
  message: z.string().nullable(),
  seeds: z.number().nullable(),
  peers: z.number().nullable(),
  nextAnnounceSeconds: z.number().nullable(),
})

const peerSchema = z.object({
  address: z.string(),
  client: z.string(),
  progress: z.number(),
  downloadRateBytesPerSecond: z.number(),
  uploadRateBytesPerSecond: z.number(),
  seed: z.boolean(),
  flags: z.string(),
})

const discoverySchema = z.object({
  dht: z.boolean(),
  pex: z.boolean(),
  lsd: z.boolean(),
  natMapping: z.boolean(),
  natStatus: z.enum(['mapped', 'unavailable', 'disabled']).nullable(),
  listenPort: z.number().nullable(),
  incomingConnections: z.boolean(),
  dhtNodes: z.number().nullable(),
  webSeeds: z.literal('disabled'),
})

const hashVersionSchema = z.union([z.literal(1), z.literal(2)])

export const helperPreviewSchema = z.object({
  title: z.string(),
  totalBytes: z.number(),
  files: z.array(torrentFileSchema),
  fileCount: z.number(),
  infoHash: z.string(),
  hashVersion: hashVersionSchema,
  isPrivate: z.boolean(),
  trackers: z.array(trackerSchema),
  sourceKind: z.enum(['file', 'infohash', 'magnet']),
  createdAt: z.string().nullable(),
  createdBy: z.string().nullable(),
  comment: z.string().nullable(),
  webSeedCount: z.number(),
  metadataPath: z.string().optional(),
})

export const helperTorrentStatusSchema = z.object({
  id: z.string(),
  title: z.string(),
  state: z.string(),
  progress: z.number(),
  downloadedBytes: z.number(),
  totalBytes: z.number(),
  downloadRateBytesPerSecond: z.number(),
  uploadRateBytesPerSecond: z.number(),
  etaSeconds: z.number().nullable(),
  uploadedBytes: z.number(),
  ratio: z.number().nullable(),
  seedsConnected: z.number(),
  seedsAvailable: z.number().nullable(),
  peersConnected: z.number(),
  peersAvailable: z.number().nullable(),
  isPrivate: z.boolean(),
  infoHash: z.string(),
  hashVersion: hashVersionSchema,
  files: z.array(torrentFileSchema),
  trackers: z.array(trackerSchema),
  peers: z.array(peerSchema),
  downloadLimitBytesPerSecond: z.number().nullable(),
  uploadLimitBytesPerSecond: z.number().nullable(),
  maxConnections: z.number().nullable(),
  seedAfterComplete: z.boolean(),
  discovery: discoverySchema,
  error: z.string().nullable(),
})

export const helperSessionConfigureSchema = z.object({
  listenPort: z.number().nullable(),
  dhtNodes: z.number(),
  profile: z.string(),
  natMapping: z.boolean(),
})

export const helperResolveStartSchema = z.object({
  started: z.boolean(),
})

export const helperResolveCancelSchema = z.object({
  cancelled: z.boolean(),
})

export const helperRemoveSchema = z.object({
  removed: z.boolean(),
  infoHash: z.string(),
})

export const helperShutdownSchema = z.object({
  stopped: z.boolean(),
})

export const helperResolveProgressSchema = z.object({
  requestId: z.string(),
  dhtNodes: z.number().nullable(),
  peers: z.number().nullable(),
  elapsedMs: z.number(),
  message: z.string(),
})

export const helperResolveReadySchema = z.object({
  requestId: z.string(),
  preview: helperPreviewSchema,
  metadataPath: z.string(),
})

export const helperResolveTerminalSchema = z.object({
  requestId: z.string(),
  code: z.string().optional(),
  message: z.string().optional(),
})

export const helperTorrentCompletedSchema = z.object({
  id: z.string(),
  seeding: z.boolean(),
  stopped: z.boolean(),
  status: helperTorrentStatusSchema,
})

export const helperTorrentErrorSchema = z.object({
  id: z.string(),
  message: z.string(),
})
