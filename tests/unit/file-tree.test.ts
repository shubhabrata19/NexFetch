import { describe, expect, it } from 'vitest'
import type { TorrentFileEntry, TorrentFilePriority } from '@shared/domain/torrent'
import {
  buildFileTree,
  collectFolderKeys,
  countFiles,
  descendantFileIndices,
  filterFileTree,
  flattenFileTree,
  prioritiesMatch,
  selectedBytesForPriorities,
  sortFileTree,
} from '@renderer/features/torrent/file-tree'

function file(
  index: number,
  path: string,
  sizeBytes: number,
  priority: TorrentFilePriority = 4,
  downloadedBytes: number | null = null,
): TorrentFileEntry {
  return {
    index,
    path,
    name: path.split('/').pop() ?? path,
    sizeBytes,
    selected: priority > 0,
    priority,
    executable: false,
    downloadedBytes,
  }
}

const files = [
  file(0, 'Show/Season 1/E01.mkv', 100, 4, 50),
  file(1, 'Show/Season 1/E02.mkv', 200, 0, 0),
  file(2, 'Show/Season 2/E01.mkv', 350, 7, 350),
  file(3, 'readme.txt', 10, 4, 10),
]

function folder(node: ReturnType<typeof buildFileTree>[number] | undefined) {
  if (!node || node.kind !== 'folder') throw new Error('Expected a folder node')
  return node
}

function nodeAt(nodes: ReturnType<typeof buildFileTree>, index: number) {
  const node = nodes[index]
  if (!node) throw new Error('Missing tree node')
  return node
}

describe('torrent file tree', () => {
  it('groups nested folders and aggregates sizes, progress, and priorities', () => {
    const tree = buildFileTree(files)
    expect(tree.map((node) => node.name)).toEqual(['Show', 'readme.txt'])
    expect(countFiles(tree)).toBe(4)

    const show = folder(tree[0])
    expect(show.fileCount).toBe(3)
    expect(show.totalBytes).toBe(650)
    expect(show.downloadedBytes).toBe(400)
    expect(show.priority).toBeNull()

    const season1 = folder(show.children[0])
    expect(season1.name).toBe('Season 1')
    expect(season1.priority).toBeNull()
    const season2 = folder(show.children[1])
    expect(season2.priority).toBe(7)
  })

  it('applies draft priority overrides to the tree', () => {
    const draft = new Map<number, TorrentFilePriority>([[1, 4]])
    const tree = buildFileTree(files, draft)
    const show = folder(tree[0])
    const season1 = folder(show.children[0])

    expect(season1.priority).toBe(4)
    expect(selectedBytesForPriorities(files, draft)).toBe(660)
  })

  it('filters by path and keeps whole subtrees for matching folders', () => {
    const tree = buildFileTree(files)

    const e02 = filterFileTree(tree, 'e02')
    expect(countFiles(e02)).toBe(1)
    expect(folder(e02[0]).children).toHaveLength(1)

    const season2 = filterFileTree(tree, 'season 2')
    expect(countFiles(season2)).toBe(1)

    const readme = filterFileTree(tree, 'readme')
    expect(readme).toHaveLength(1)
    expect(readme[0]?.kind).toBe('file')
  })

  it('sorts folders before files and orders each group by the sort key', () => {
    const tree = sortFileTree(buildFileTree(files), 'size', 'desc')
    expect(tree.map((node) => node.name)).toEqual(['Show', 'readme.txt'])
    const show = folder(tree[0])
    expect(show.children.map((node) => node.name)).toEqual(['Season 2', 'Season 1'])
    const season1 = folder(show.children[1])
    expect(season1.children.map((node) => node.name)).toEqual(['E02.mkv', 'E01.mkv'])
  })

  it('flattens only expanded folders unless a search forces expansion', () => {
    const tree = buildFileTree(files)

    const collapsed = flattenFileTree(tree, new Set())
    expect(collapsed.map((row) => row.node.name)).toEqual(['Show', 'readme.txt'])

    const expanded = flattenFileTree(
      tree,
      new Set(['Show', 'Show/Season 1']),
    )
    expect(expanded).toHaveLength(6)

    const forced = flattenFileTree(tree, new Set(), true)
    expect(forced).toHaveLength(7)
    expect(forced[2]?.depth).toBe(2)
  })

  it('collects folder keys and descendant file indices', () => {
    const tree = buildFileTree(files)
    expect(collectFolderKeys(tree)).toEqual(['Show', 'Show/Season 1', 'Show/Season 2'])
    expect(descendantFileIndices(nodeAt(tree, 0))).toEqual([0, 1, 2])
    expect(descendantFileIndices(nodeAt(tree, 1))).toEqual([3])
  })

  it('compares draft priority maps', () => {
    const a = new Map<number, TorrentFilePriority>([
      [0, 4],
      [1, 0],
    ])
    const b = new Map<number, TorrentFilePriority>([
      [0, 4],
      [1, 0],
    ])
    const c = new Map<number, TorrentFilePriority>([
      [0, 4],
      [1, 7],
    ])
    expect(prioritiesMatch(a, b)).toBe(true)
    expect(prioritiesMatch(a, c)).toBe(false)
    expect(prioritiesMatch(a, new Map())).toBe(false)
  })
})
