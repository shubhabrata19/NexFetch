import { useMemo } from 'react'
import type { ReactNode } from 'react'
import type { TorrentFileEntry, TorrentFilePriority } from '@shared/domain/torrent'
import { TORRENT_FILE_PRIORITY } from '@shared/domain/torrent'
import { Icon } from '../../components/Icon'
import { formatBytes } from '../../lib/format'
import {
  buildFileTree,
  collectFolderKeys,
  countFiles,
  descendantFileIndices,
  filterFileTree,
  flattenFileTree,
  sortFileTree,
} from './file-tree'
import type { SortDirection, TorrentFileSortKey, TorrentTreeNode } from './file-tree'

export const FILE_PRIORITY_OPTIONS: ReadonlyArray<{
  value: TorrentFilePriority
  label: string
}> = [
  { value: TORRENT_FILE_PRIORITY.skip, label: 'Skip' },
  { value: TORRENT_FILE_PRIORITY.low, label: 'Low' },
  { value: TORRENT_FILE_PRIORITY.normal, label: 'Normal' },
  { value: TORRENT_FILE_PRIORITY.high, label: 'High' },
]

function isPriority(value: number): value is TorrentFilePriority {
  return (
    value === TORRENT_FILE_PRIORITY.skip ||
    value === TORRENT_FILE_PRIORITY.low ||
    value === TORRENT_FILE_PRIORITY.normal ||
    value === TORRENT_FILE_PRIORITY.high
  )
}

function priorityClass(priority: TorrentFilePriority | null): string {
  if (priority === null) return 'priority-select--mixed'
  if (priority === TORRENT_FILE_PRIORITY.skip) return 'priority-select--skip'
  if (priority === TORRENT_FILE_PRIORITY.low) return 'priority-select--low'
  if (priority === TORRENT_FILE_PRIORITY.high) return 'priority-select--high'
  return 'priority-select--normal'
}

function PrioritySelect({
  value,
  mixed,
  disabled,
  label,
  onChange,
}: {
  value: TorrentFilePriority | null
  mixed: boolean
  disabled: boolean
  label: string
  onChange: (priority: TorrentFilePriority) => void
}) {
  return (
    <select
      className={`select priority-select ${priorityClass(mixed ? null : value)}`}
      value={mixed ? 'mixed' : String(value ?? TORRENT_FILE_PRIORITY.normal)}
      aria-label={label}
      title={disabled ? 'Priorities are read-only for finished torrents' : undefined}
      disabled={disabled}
      onChange={(event) => {
        const priority = Number(event.target.value)
        if (isPriority(priority)) onChange(priority)
      }}
    >
      {mixed ? (
        <option value="mixed" disabled>
          Mixed
        </option>
      ) : null}
      {FILE_PRIORITY_OPTIONS.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

function nodePercent(node: TorrentTreeNode): number | null {
  if (node.kind === 'file') {
    if (node.file.downloadedBytes === null || node.file.sizeBytes <= 0) return null
    return Math.min(100, (node.file.downloadedBytes / node.file.sizeBytes) * 100)
  }
  if (node.downloadedBytes === null || node.totalBytes <= 0) return null
  return Math.min(100, (node.downloadedBytes / node.totalBytes) * 100)
}

function TreeRow({
  node,
  depth,
  expanded,
  forceExpand,
  editable,
  showProgress,
  onToggleFolder,
  onSetPriority,
}: {
  node: TorrentTreeNode
  depth: number
  expanded: ReadonlySet<string>
  forceExpand: boolean
  editable: boolean
  showProgress: boolean
  onToggleFolder: (key: string) => void
  onSetPriority: (indices: number[], priority: TorrentFilePriority) => void
}) {
  const folder = node.kind === 'folder' ? node : null
  const open = folder ? forceExpand || expanded.has(folder.key) : false
  const priority = node.priority
  const mixed = folder !== null && folder.priority === null
  const skipped = !mixed && priority === TORRENT_FILE_PRIORITY.skip
  const percent = showProgress ? nodePercent(node) : null
  const sizeLabel =
    node.kind === 'file'
      ? showProgress
        ? `${formatBytes(node.file.downloadedBytes)} / ${formatBytes(node.file.sizeBytes)}`
        : formatBytes(node.file.sizeBytes)
      : showProgress
        ? `${formatBytes(node.downloadedBytes)} / ${formatBytes(node.totalBytes)}`
        : formatBytes(node.totalBytes)

  return (
    <div
      role="treeitem"
      aria-level={depth + 1}
      aria-expanded={folder ? open : undefined}
      className={`torrent-file-row torrent-file-tree-row${folder ? ' torrent-file-row--folder' : ''}${skipped ? ' torrent-file-row--skipped' : ''}`}
      style={{ paddingLeft: `${10 + depth * 16}px` }}
    >
      <span className="torrent-file-main">
        {folder ? (
          <button
            type="button"
            className="torrent-file-disclosure"
            onClick={() => onToggleFolder(folder.key)}
            aria-expanded={open}
            aria-label={`${open ? 'Collapse' : 'Expand'} ${folder.name}`}
          >
            <Icon name={open ? 'chevron-down' : 'chevron-right'} size={14} />
          </button>
        ) : (
          <span className="torrent-file-disclosure torrent-file-disclosure--spacer" aria-hidden="true" />
        )}
        <span className="torrent-file-name" title={node.path}>
          {node.name}
        </span>
        {folder ? (
          <span className="torrent-file-count">
            {folder.fileCount} {folder.fileCount === 1 ? 'file' : 'files'}
          </span>
        ) : null}
        {node.kind === 'file' && node.file.executable ? (
          <span className="badge badge--warning">Executable</span>
        ) : null}
        {folder?.hasExecutable ? <span className="badge badge--warning">Executable</span> : null}
      </span>
      <span className="torrent-file-size">{sizeLabel}</span>
      <PrioritySelect
        value={priority}
        mixed={mixed}
        disabled={!editable}
        label={`Priority for ${node.path}`}
        onChange={(next) => onSetPriority(descendantFileIndices(node), next)}
      />
      {showProgress ? (
        <span className="torrent-file-progress">
          <span className="progress-track progress-track--compact">
            <span className="progress-fill" style={{ width: `${percent ?? 0}%` }} />
          </span>
        </span>
      ) : null}
    </div>
  )
}

export interface TorrentFileTreeProps {
  files: TorrentFileEntry[]
  priorities: ReadonlyMap<number, TorrentFilePriority>
  editable: boolean
  showProgress: boolean
  onSetPriority: (indices: number[], priority: TorrentFilePriority) => void
  query: string
  onQueryChange: (query: string) => void
  sortKey: TorrentFileSortKey
  sortDirection: SortDirection
  onSortKeyChange: (key: TorrentFileSortKey) => void
  onToggleSortDirection: () => void
  expanded: ReadonlySet<string>
  onToggleFolder: (key: string) => void
  onExpandAll: () => void
  onCollapseAll: () => void
  /** Optional banner rendered between the toolbar and the file list. */
  listBanner?: ReactNode
  emptyMessage?: string
}

export function TorrentFileTree({
  files,
  priorities,
  editable,
  showProgress,
  onSetPriority,
  query,
  onQueryChange,
  sortKey,
  sortDirection,
  onSortKeyChange,
  onToggleSortDirection,
  expanded,
  onToggleFolder,
  onExpandAll,
  onCollapseAll,
  listBanner,
  emptyMessage = 'No files match the search.',
}: TorrentFileTreeProps) {
  const tree = useMemo(() => buildFileTree(files, priorities), [files, priorities])
  const filtered = useMemo(() => filterFileTree(tree, query), [tree, query])
  const sorted = useMemo(
    () => sortFileTree(filtered, sortKey, sortDirection),
    [filtered, sortKey, sortDirection],
  )
  const forceExpand = query.trim().length > 0
  const rows = useMemo(
    () => flattenFileTree(sorted, expanded, forceExpand),
    [sorted, expanded, forceExpand],
  )
  const visibleCount = countFiles(sorted)

  return (
    <div className="torrent-file-tree">
      <div className="file-tree-toolbar">
        <label className="file-tree-search-field">
          <Icon name="search" size={14} />
          <input
            className="text-input"
            type="search"
            placeholder="Search files"
            aria-label="Search torrent files"
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
          />
        </label>
        <div className="file-tree-toolbar-group">
          <select
            className="select file-tree-sort"
            value={sortKey}
            aria-label="Sort files"
            onChange={(event) => onSortKeyChange(event.target.value as TorrentFileSortKey)}
          >
            <option value="name">Name</option>
            <option value="size">Size</option>
            <option value="priority">Priority</option>
            <option value="progress">Progress</option>
          </select>
          <button
            type="button"
            className="file-tree-icon-button"
            onClick={onToggleSortDirection}
            title={`Sort ${sortDirection === 'asc' ? 'descending' : 'ascending'}`}
            aria-label={`Sort ${sortDirection === 'asc' ? 'descending' : 'ascending'}`}
          >
            <Icon name={sortDirection === 'asc' ? 'arrow-up' : 'arrow-down'} size={14} />
          </button>
        </div>
        <div className="file-tree-toolbar-group">
          <button
            type="button"
            className="file-tree-icon-button"
            onClick={onExpandAll}
            title="Expand all folders"
            aria-label="Expand all folders"
          >
            <Icon name="chevrons-down" size={14} />
          </button>
          <button
            type="button"
            className="file-tree-icon-button"
            onClick={onCollapseAll}
            title="Collapse all folders"
            aria-label="Collapse all folders"
          >
            <Icon name="chevrons-up" size={14} />
          </button>
        </div>
        <span className="file-tree-toolbar-spacer" />
        <span className="file-tree-count">
          {visibleCount === files.length
            ? `${files.length} ${files.length === 1 ? 'file' : 'files'}`
            : `${visibleCount} of ${files.length} files`}
        </span>
      </div>
      {listBanner}
      {rows.length === 0 ? (
        <p className="torrent-empty-tab">{emptyMessage}</p>
      ) : (
        <div
          className="torrent-file-list torrent-file-tree-list"
          role="tree"
          aria-label="Torrent files"
        >
          {rows.map(({ node, depth }) => (
            <TreeRow
              key={node.key}
              node={node}
              depth={depth}
              expanded={expanded}
              forceExpand={forceExpand}
              editable={editable}
              showProgress={showProgress}
              onToggleFolder={onToggleFolder}
              onSetPriority={onSetPriority}
            />
          ))}
        </div>
      )}
    </div>
  )
}

export function allFolderKeys(files: TorrentFileEntry[]): string[] {
  return collectFolderKeys(buildFileTree(files))
}
