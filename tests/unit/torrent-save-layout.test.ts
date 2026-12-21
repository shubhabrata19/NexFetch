import { describe, expect, it } from 'vitest'
import { dirname, join, resolve } from 'node:path'
import {
  isWithinDirectory,
  resolveTorrentSaveLayout,
  torrentRootFolder,
} from '@main/services/torrent-save-layout'

describe('torrent save layout', () => {
  it('keeps single-file torrents writing inside the destination folder', () => {
    const destination = resolve('/downloads', 'Movie')
    const layout = resolveTorrentSaveLayout(destination, [{ path: 'movie.mkv' }])

    expect(layout).toEqual({
      saveRoot: destination,
      rootFolder: null,
      outputDirectory: destination,
    })
  })

  it('preserves the existing layout when the destination is the torrent folder', () => {
    const destination = resolve('/downloads', 'Sintel')
    const files = [{ path: 'Sintel/a.mkv' }, { path: 'Sintel/sub/b.srt' }]
    const layout = resolveTorrentSaveLayout(destination, files)

    expect(layout.saveRoot).toBe(dirname(destination))
    expect(layout.rootFolder).toBe('Sintel')
    expect(layout.outputDirectory).toBe(destination)
    expect(torrentRootFolder(files)).toBe('Sintel')
  })

  it('confines mismatched multi-file destinations inside the selected folder', () => {
    const destination = resolve('/downloads', 'custom-folder')
    const files = [{ path: 'Sintel/a.mkv' }, { path: 'Sintel/sub/b.srt' }]
    const layout = resolveTorrentSaveLayout(destination, files)

    expect(layout.saveRoot).toBe(destination)
    expect(layout.outputDirectory).toBe(join(destination, 'Sintel'))
    expect(isWithinDirectory(destination, layout.outputDirectory)).toBe(true)
  })

  it('stays confined when multi-file entries have no usable root folder', () => {
    const destination = resolve('/downloads', 'custom-folder')
    const layout = resolveTorrentSaveLayout(destination, [{ path: '' }, { path: '' }])

    expect(layout.saveRoot).toBe(destination)
    expect(layout.outputDirectory).toBe(destination)
    expect(layout.rootFolder).toBeNull()
  })

  it('never takes the parent branch when entries have mixed roots', () => {
    const destination = resolve('/downloads', 'Sintel')
    const files = [{ path: 'Sintel/a.mkv' }, { path: 'Other/evil.exe' }]

    expect(torrentRootFolder(files)).toBeNull()
    const layout = resolveTorrentSaveLayout(destination, files)

    expect(layout.saveRoot).toBe(destination)
    expect(layout.outputDirectory).toBe(destination)
    expect(isWithinDirectory(destination, layout.saveRoot)).toBe(true)
  })

  it('normalizes backslash separators when checking the shared root', () => {
    const files = [{ path: 'Sintel\\a.mkv' }, { path: 'Sintel\\sub\\b.srt' }]
    expect(torrentRootFolder(files)).toBe('Sintel')

    const mixed = [{ path: 'Sintel\\a.mkv' }, { path: 'Other\\b.srt' }]
    expect(torrentRootFolder(mixed)).toBeNull()
  })

  it('detects path containment without prefix false positives', () => {
    expect(isWithinDirectory('/downloads', '/downloads/file')).toBe(true)
    expect(isWithinDirectory('/downloads', '/downloads')).toBe(true)
    expect(isWithinDirectory('/downloads', '/downloads-evil/file')).toBe(false)
    expect(isWithinDirectory('/downloads', '/downloads/../outside')).toBe(false)
  })
})
