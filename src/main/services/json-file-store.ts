import { randomUUID } from 'node:crypto'
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { ensurePrivateDirectory, restrictFilePermissions } from './private-fs'

/**
 * Small dependency-free JSON store with atomic-ish replacement. The repository
 * interfaces around it allow a later migration to SQLite without touching the
 * rest of the application.
 */
export class JsonFileStore<T> {
  constructor(readonly filePath: string) {}

  read(): T | null {
    try {
      const raw = readFileSync(this.filePath, 'utf8')
      return JSON.parse(raw) as T
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  write(value: T): void {
    const directory = dirname(this.filePath)
    ensurePrivateDirectory(directory)
    const temporaryPath = join(
      directory,
      `.${basename(this.filePath)}.${process.pid}.${randomUUID()}.tmp`,
    )
    writeFileSync(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600,
      flag: 'wx',
    })

    try {
      try {
        renameSync(temporaryPath, this.filePath)
      } catch {
        rmSync(this.filePath, { force: true })
        renameSync(temporaryPath, this.filePath)
      }
    } catch (error) {
      rmSync(temporaryPath, { force: true })
      throw error
    }
    restrictFilePermissions(this.filePath)
  }
}
