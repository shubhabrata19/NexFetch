import { afterEach, describe, expect, it } from 'vitest'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isRiskyExtension, markFileOfTheWeb } from '@main/services/zone-identifier'

const directories: string[] = []

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
})

describe('download protection', () => {
  it('flags executable, script, macro, and image payload extensions', () => {
    for (const name of [
      'setup.exe',
      'run.BAT',
      'script.ps1',
      'shortcut.lnk',
      'macro.docm',
      'sheet.xlsm',
      'deck.pptm',
      'image.iso',
      'library.dll',
      'help.hta',
    ]) {
      expect(isRiskyExtension(name), name).toBe(true)
    }
    for (const name of ['movie.mkv', 'report.pdf', 'song.flac', 'archive.zip', 'photo.jpg']) {
      expect(isRiskyExtension(name), name).toBe(false)
    }
  })

  it('does nothing on non-Windows platforms', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'nexfetch-motw-'))
    directories.push(directory)
    const file = join(directory, 'setup.exe')
    writeFileSync(file, 'payload')

    await expect(markFileOfTheWeb(file, { platform: 'linux' })).resolves.toBe(false)
    expect(() => readFileSync(`${file}:Zone.Identifier`, 'utf8')).toThrow()
  })

  it.skipIf(process.platform !== 'win32')(
    'writes a Zone.Identifier alternate data stream on Windows',
    async () => {
      const directory = mkdtempSync(join(tmpdir(), 'nexfetch-motw-'))
      directories.push(directory)
      const file = join(directory, 'setup.exe')
      writeFileSync(file, 'payload')

      await expect(markFileOfTheWeb(file)).resolves.toBe(true)
      const zone = readFileSync(`${file}:Zone.Identifier`, 'utf8')
      expect(zone).toContain('[ZoneTransfer]')
      expect(zone).toContain('ZoneId=3')
      expect(readFileSync(file, 'utf8')).toBe('payload')
    },
  )
})
