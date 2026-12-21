'use strict'

/**
 * electron-builder `beforePack` hook.
 *
 * The torrent helper is built locally with PyInstaller and its binary is not
 * reproducible enough to commit a stable hash to the source manifest. Before
 * packaging, this hook hashes the helper that is actually being shipped and
 * writes a generated manifest with that digest filled in. The packaged app
 * verifies every bundled binary against this generated manifest and refuses
 * to run anything that is missing a pin.
 */

const { createHash } = require('node:crypto')
const { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')

const projectRoot = join(__dirname, '..')
const DEFAULT_MANIFEST_PATH = join(projectRoot, 'resources', 'binaries.manifest.json')
const DEFAULT_OUTPUT_PATH = join(projectRoot, 'build', 'binaries.manifest.json')
const SHA256_PATTERN = /^[0-9a-f]{64}$/

function sha256File(path) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256')
    const stream = createReadStream(path)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', reject)
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

async function preparePackagedManifest(options = {}) {
  const manifestPath = options.manifestPath ?? DEFAULT_MANIFEST_PATH
  const outputPath = options.outputPath ?? DEFAULT_OUTPUT_PATH
  const platform = options.platform ?? `${process.platform}-${process.arch}`
  const bundledRoot = options.bundledRoot ?? join(projectRoot, 'resources')
  const logger = options.logger ?? console

  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  if (
    !manifest ||
    typeof manifest !== 'object' ||
    manifest.schemaVersion !== 1 ||
    !manifest.platforms ||
    typeof manifest.platforms !== 'object'
  ) {
    throw new Error(`Invalid binaries manifest: ${manifestPath}`)
  }

  const artifacts = manifest.platforms[platform]
  if (artifacts && typeof artifacts === 'object') {
    for (const [id, artifact] of Object.entries(artifacts)) {
      if (!artifact || typeof artifact !== 'object') continue
      if (typeof artifact.sha256 === 'string' && SHA256_PATTERN.test(artifact.sha256)) continue
      const file = typeof artifact.file === 'string' ? artifact.file : ''
      const filePath = file ? join(bundledRoot, 'bin', platform, file) : ''
      if (filePath && existsSync(filePath)) {
        artifact.sha256 = await sha256File(filePath)
        logger.log(`[prepare-packaged-manifest] pinned ${id}: ${artifact.sha256}`)
      } else {
        logger.warn(
          `[prepare-packaged-manifest] ${id}: no built binary at ${filePath || '(missing file name)'}; packaged builds will refuse to run it`,
        )
      }
    }
  }

  mkdirSync(dirname(outputPath), { recursive: true })
  writeFileSync(outputPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
  return { manifest, outputPath }
}

module.exports = {
  beforePack: async () => {
    await preparePackagedManifest()
  },
  preparePackagedManifest,
}

if (require.main === module) {
  preparePackagedManifest().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
