import { writeFile } from 'node:fs/promises'
import { extname } from 'node:path'

/**
 * File types that can execute code or embed macros when opened. Mirrors
 * EXECUTABLE_EXTENSIONS in tools/torrent-helper/nexfetch_torrent_helper.py so
 * the UI warning badges and the download protection agree.
 */
export const RISKY_FILE_EXTENSIONS: ReadonlySet<string> = new Set([
  '.exe',
  '.msi',
  '.bat',
  '.cmd',
  '.com',
  '.scr',
  '.pif',
  '.cpl',
  '.jar',
  '.ps1',
  '.vbs',
  '.js',
  '.hta',
  '.wsf',
  '.wsh',
  '.msc',
  '.lnk',
  '.url',
  '.reg',
  '.dll',
  '.chm',
  '.docm',
  '.dotm',
  '.xlsm',
  '.xltm',
  '.pptm',
  '.potm',
  '.ppam',
  '.xlam',
  '.iso',
  '.img',
  '.vhd',
  '.vhdx',
])

export function isRiskyExtension(filePath: string): boolean {
  return RISKY_FILE_EXTENSIONS.has(extname(filePath).toLowerCase())
}

const ZONE_IDENTIFIER_CONTENT = '[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=about:internet\r\n'

/**
 * Adds a Windows Mark-of-the-Web (Zone.Identifier alternate data stream) to a
 * downloaded file so SmartScreen/Office apply their usual protection. This is
 * best-effort: non-Windows platforms and filesystems without ADS support are
 * silently skipped.
 */
export async function markFileOfTheWeb(
  filePath: string,
  options: { platform?: NodeJS.Platform } = {},
): Promise<boolean> {
  if ((options.platform ?? process.platform) !== 'win32') return false
  if (!filePath || filePath.includes('\0')) return false
  try {
    await writeFile(`${filePath}:Zone.Identifier`, ZONE_IDENTIFIER_CONTENT, 'utf8')
    return true
  } catch {
    return false
  }
}
