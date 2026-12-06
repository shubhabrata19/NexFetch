import type {
  TorrentFileEntry,
  TorrentFilePriority,
} from '@shared/domain/torrent'
import { TORRENT_FILE_PRIORITY } from '@shared/domain/torrent'

export type TorrentFileSortKey = 'name' | 'size' | 'priority' | 'progress'
export type SortDirection = 'asc' | 'desc'

export interface TorrentTreeFileNode {
  kind: 'file'
  key: string
  name: string
  path: string
  file: TorrentFileEntry
  /** Effective priority for the current draft. */
  priority: TorrentFilePriority
}

export interface TorrentTreeFolderNode {
  kind: 'folder'
  key: string
  name: string
  path: string
  children: TorrentTreeNode[]
  fileCount: number
  totalBytes: number
  /** Null when none of the descendants report local progress. */
  downloadedBytes: number | null
  hasExecutable: boolean
  /** The shared priority of all descendants, or null when they differ. */
  priority: TorrentFilePriority | null
}

export type TorrentTreeNode = TorrentTreeFileNode | TorrentTreeFolderNode

export interface TorrentTreeRow {
  node: TorrentTreeNode
  depth: number
}

interface DraftFolder {
  key: string
  path: string
  name: string
  folders: Map<string, DraftFolder>
  files: DraftFileNode[]
}

type DraftFileNode = Omit<TorrentTreeFileNode, 'priority'>

export function effectiveFilePriority(
  file: TorrentFileEntry,
  priorities: ReadonlyMap<number, TorrentFilePriority>,
): TorrentFilePriority {
  return priorities.get(file.index) ?? file.priority ?? TORRENT_FILE_PRIORITY.normal
}

function nodeName(a: TorrentTreeNode, b: TorrentTreeNode): number {
  return a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })
}

function priorityRank(priority: TorrentFilePriority | null): number {
  switch (priority) {
    case TORRENT_FILE_PRIORITY.skip:
      return 0
    case TORRENT_FILE_PRIORITY.low:
      return 1
    case TORRENT_FILE_PRIORITY.high:
      return 3
    default:
      return 2
  }
}

function nodeSize(node: TorrentTreeNode): number {
  return node.kind === 'file' ? node.file.sizeBytes : node.totalBytes
}

function nodeProgress(node: TorrentTreeNode): number {
  if (node.kind === 'file') {
    const downloaded = node.file.downloadedBytes
    if (downloaded === null || node.file.sizeBytes <= 0) return 0
    return downloaded / node.file.sizeBytes
  }
  if (node.downloadedBytes === null || node.totalBytes <= 0) return 0
  return node.downloadedBytes / node.totalBytes
}

function compareNodes(
  a: TorrentTreeNode,
  b: TorrentTreeNode,
  key: TorrentFileSortKey,
): number {
  if (key === 'size') return nodeSize(a) - nodeSize(b)
  if (key === 'priority') return priorityRank(a.priority) - priorityRank(b.priority)
  if (key === 'progress') return nodeProgress(a) - nodeProgress(b)
  return 0
}

function finalizeFolder(
  folder: DraftFolder,
  priorities: ReadonlyMap<number, TorrentFilePriority>,
): {
  node: TorrentTreeFolderNode
  priorities: Set<TorrentFilePriority>
} {
  const childFolders = [...folder.folders.values()]
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map((child) => finalizeFolder(child, priorities))
  const childFiles = [...folder.files]
    .map((file) => ({
      ...file,
      priority: effectiveFilePriority(file.file, priorities),
    }))
    .sort(nodeName)

  const children: TorrentTreeNode[] = [
    ...childFolders.map((child) => child.node),
    ...childFiles,
  ]

  const prioritySet = new Set<TorrentFilePriority>()
  let fileCount = 0
  let totalBytes = 0
  let downloadedBytes = 0
  let downloadedKnown = false
  let hasExecutable = false

  for (const child of children) {
    if (child.kind === 'file') {
      fileCount += 1
      totalBytes += child.file.sizeBytes
      if (child.file.downloadedBytes !== null) {
        downloadedBytes += child.file.downloadedBytes
        downloadedKnown = true
      }
      hasExecutable = hasExecutable || child.file.executable
      prioritySet.add(child.priority)
    } else {
      fileCount += child.fileCount
      totalBytes += child.totalBytes
      if (child.downloadedBytes !== null) {
        downloadedBytes += child.downloadedBytes
        downloadedKnown = true
      }
      hasExecutable = hasExecutable || child.hasExecutable
      const childPrioritySet = childFolders.find((entry) => entry.node === child)?.priorities
      for (const priority of childPrioritySet ?? []) prioritySet.add(priority)
    }
  }

  const priority =
    prioritySet.size === 1 ? ([...prioritySet][0] as TorrentFilePriority) : null

  return {
    node: {
      kind: 'folder',
      key: folder.key,
      name: folder.name,
      path: folder.path,
      children,
      fileCount,
      totalBytes,
      downloadedBytes: downloadedKnown ? downloadedBytes : null,
      hasExecutable,
      priority,
    },
    priorities: prioritySet,
  }
}

/**
 * Builds a folder tree from flat torrent file paths. `priorities` overrides the
 * persisted file priority, which lets the UI show an in-progress draft.
 */
export function buildFileTree(
  files: TorrentFileEntry[],
  priorities: ReadonlyMap<number, TorrentFilePriority> = new Map(),
): TorrentTreeNode[] {
  const root: DraftFolder = {
    key: '',
    path: '',
    name: '',
    folders: new Map(),
    files: [],
  }

  for (const file of files) {
    const parts = file.path.split('/')
    const folderParts = parts.slice(0, -1)
    let current = root
    let path = ''
    for (const part of folderParts) {
      path = path ? `${path}/${part}` : part
      let next = current.folders.get(part)
      if (!next) {
        next = {
          key: path,
          path,
          name: part,
          folders: new Map(),
          files: [],
        }
        current.folders.set(part, next)
      }
      current = next
    }
    current.files.push({
      kind: 'file',
      key: file.path,
      name: file.name || parts[parts.length - 1] || file.path,
      path: file.path,
      file,
    })
  }

  return [
    ...[...root.folders.values()]
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
      .map((folder) => finalizeFolder(folder, priorities).node),
    ...root.files
      .map((file) => ({
        ...file,
        priority: effectiveFilePriority(file.file, priorities),
      }))
      .sort(nodeName),
  ]
}

/** Filters files by path substring; a matching folder keeps its whole subtree. */
export function filterFileTree(nodes: TorrentTreeNode[], query: string): TorrentTreeNode[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return nodes

  const filterNode = (node: TorrentTreeNode): TorrentTreeNode | null => {
    if (node.kind === 'file') {
      return node.path.toLowerCase().includes(normalized) ? node : null
    }
    if (node.path.toLowerCase().includes(normalized)) return node
    const children = node.children
      .map(filterNode)
      .filter((child): child is TorrentTreeNode => child !== null)
    if (children.length === 0) return null
    return { ...node, children }
  }

  return nodes
    .map(filterNode)
    .filter((node): node is TorrentTreeNode => node !== null)
}

export function sortFileTree(
  nodes: TorrentTreeNode[],
  key: TorrentFileSortKey,
  direction: SortDirection,
): TorrentTreeNode[] {
  const factor = direction === 'asc' ? 1 : -1
  return [...nodes]
    .sort((a, b) => {
      // Folders stay grouped above files regardless of the active sort.
      if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1
      const result = compareNodes(a, b, key)
      return result !== 0 ? factor * result : nodeName(a, b)
    })
    .map((node) =>
      node.kind === 'folder'
        ? { ...node, children: sortFileTree(node.children, key, direction) }
        : node,
    )
}

export function flattenFileTree(
  nodes: TorrentTreeNode[],
  expanded: ReadonlySet<string>,
  forceExpand = false,
  depth = 0,
  rows: TorrentTreeRow[] = [],
): TorrentTreeRow[] {
  for (const node of nodes) {
    rows.push({ node, depth })
    if (node.kind === 'folder' && (forceExpand || expanded.has(node.key))) {
      flattenFileTree(node.children, expanded, forceExpand, depth + 1, rows)
    }
  }
  return rows
}

export function collectFolderKeys(nodes: TorrentTreeNode[]): string[] {
  const keys: string[] = []
  for (const node of nodes) {
    if (node.kind === 'folder') {
      keys.push(node.key)
      keys.push(...collectFolderKeys(node.children))
    }
  }
  return keys
}

export function descendantFileIndices(node: TorrentTreeNode): number[] {
  if (node.kind === 'file') return [node.file.index]
  return node.children.flatMap(descendantFileIndices)
}

export function countFiles(nodes: TorrentTreeNode[]): number {
  let total = 0
  for (const node of nodes) {
    if (node.kind === 'file') total += 1
    else total += countFiles(node.children)
  }
  return total
}

export function selectedBytesForPriorities(
  files: TorrentFileEntry[],
  priorities: ReadonlyMap<number, TorrentFilePriority>,
): number {
  return files.reduce(
    (total, file) =>
      effectiveFilePriority(file, priorities) > 0 ? total + file.sizeBytes : total,
    0,
  )
}

export function prioritiesMatch(
  a: ReadonlyMap<number, TorrentFilePriority>,
  b: ReadonlyMap<number, TorrentFilePriority>,
): boolean {
  if (a.size !== b.size) return false
  for (const [index, priority] of a) {
    if (b.get(index) !== priority) return false
  }
  return true
}
