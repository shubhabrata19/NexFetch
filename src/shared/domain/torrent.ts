export type TorrentHashVersion = 1 | 2
export type TorrentSourceKind = 'file' | 'infohash' | 'magnet'

/** File download priority, mapped to libtorrent's 0-7 file priorities. */
export const TORRENT_FILE_PRIORITY = {
  skip: 0,
  low: 1,
  normal: 4,
  high: 7,
} as const

export type TorrentFilePriority = (typeof TORRENT_FILE_PRIORITY)[keyof typeof TORRENT_FILE_PRIORITY]

export const TORRENT_FILE_PRIORITY_VALUES: readonly TorrentFilePriority[] = [
  TORRENT_FILE_PRIORITY.skip,
  TORRENT_FILE_PRIORITY.low,
  TORRENT_FILE_PRIORITY.normal,
  TORRENT_FILE_PRIORITY.high,
]

export interface TorrentFileEntry {
  index: number
  /** Normalized path using forward slashes. */
  path: string
  name: string
  sizeBytes: number
  selected: boolean
  /** Legacy records persisted before 0.8 may omit this field. */
  priority: TorrentFilePriority
  executable: boolean
  downloadedBytes: number | null
}

export type TorrentTrackerStatus = 'working' | 'error' | 'unknown'

export interface TorrentTrackerEntry {
  url: string
  tier: number
  status: TorrentTrackerStatus
  message: string | null
  seeds: number | null
  peers: number | null
  nextAnnounceSeconds: number | null
}

export interface TorrentPeerEntry {
  address: string
  client: string
  progress: number
  downloadRateBytesPerSecond: number
  uploadRateBytesPerSecond: number
  seed: boolean
  flags: string
}

export type TorrentNATStatus = 'mapped' | 'unavailable' | 'disabled' | null

export interface TorrentDiscovery {
  dht: boolean
  pex: boolean
  lsd: boolean
  natMapping: boolean
  natStatus: TorrentNATStatus
  listenPort: number | null
  incomingConnections: boolean
  dhtNodes: number | null
  webSeeds: 'disabled'
}

export interface TorrentPreview {
  title: string
  totalBytes: number
  files: TorrentFileEntry[]
  fileCount: number
  infoHash: string
  hashVersion: TorrentHashVersion
  isPrivate: boolean
  trackers: TorrentTrackerEntry[]
  sourceKind: TorrentSourceKind
  createdAt: string | null
  createdBy: string | null
  comment: string | null
  webSeedCount: number
}

export interface TorrentPreviewEnvelope extends TorrentPreview {
  engineId: 'torrent'
  previewToken: string
  expiresAt: string
}

export interface TorrentSelection {
  fileIndices: number[]
  downloadLimitBytesPerSecond?: number | null
  uploadLimitBytesPerSecond?: number | null
  maxConnections?: number | null
  seedAfterComplete?: boolean
}

export interface TorrentResolvedSelection {
  metadataPath: string
  infoHash: string
  hashVersion: TorrentHashVersion
  title: string
  isPrivate: boolean
  fileCount: number
  /** Selected (non-skipped) file indices. Derived from filePriorities. */
  fileIndices: number[]
  /** Index-aligned libtorrent file priorities. */
  filePriorities: TorrentFilePriority[]
  downloadLimitBytesPerSecond: number | null
  uploadLimitBytesPerSecond: number | null
  maxConnections: number | null
  seedAfterComplete: boolean
}

export interface TorrentSetupUpdate {
  destination: string
  /** Index-aligned priorities for every file in the torrent. */
  filePriorities: TorrentFilePriority[]
  downloadLimitBytesPerSecond: number | null
  uploadLimitBytesPerSecond: number | null
  maxConnections: number | null
  seedAfterComplete: boolean
}

export type TorrentMetadataPhase = 'queued' | 'searching' | 'failed' | 'cancelled'

export interface TorrentMetadataLookup {
  phase: TorrentMetadataPhase
  startedAt: string
  elapsedMs: number
  peers: number | null
  dhtNodes: number | null
  message: string
}

export interface TorrentJobDetails {
  engineId: 'torrent'
  infoHash: string
  hashVersion: TorrentHashVersion
  isPrivate: boolean
  files: TorrentFileEntry[]
  trackers: TorrentTrackerEntry[]
  peers: TorrentPeerEntry[]
  seedsConnected: number | null
  seedsAvailable: number | null
  peersConnected: number | null
  peersAvailable: number | null
  downloadRateBytesPerSecond: number | null
  uploadRateBytesPerSecond: number | null
  uploadedBytes: number | null
  ratio: number | null
  downloadLimitBytesPerSecond: number | null
  uploadLimitBytesPerSecond: number | null
  /** Per-torrent connection cap. Null inherits the connection profile. */
  maxConnections: number | null
  seedAfterComplete: boolean
  discovery: TorrentDiscovery
  /** Present only while metadata is being fetched for an info hash. */
  lookup?: TorrentMetadataLookup
}

export interface TorrentResolveProgress {
  requestId: string
  dhtNodes: number | null
  peers: number | null
  elapsedMs: number
  message: string
}
