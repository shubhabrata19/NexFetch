#!/usr/bin/env node
/**
 * Verifies that a packaged NexFetch executable has the expected Electron
 * fuse wire. Usage:
 *   node scripts/verify-fuses.mjs <NexFetch.exe | release-dir | win-unpacked-dir>
 */

import { existsSync, statSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { FuseV1Options, getCurrentFuseWire } = require('@electron/fuses')

// Raw fuse-wire states from @electron/fuses/dist/constants (ASCII codes).
const FuseState = Object.freeze({
  DISABLE: 48,
  ENABLE: 49,
  REMOVED: 114,
  INHERIT: 144,
})

export const EXPECTED_FUSES = [
  ['RunAsNode', FuseV1Options.RunAsNode, FuseState.DISABLE],
  ['EnableCookieEncryption', FuseV1Options.EnableCookieEncryption, FuseState.ENABLE],
  [
    'EnableNodeOptionsEnvironmentVariable',
    FuseV1Options.EnableNodeOptionsEnvironmentVariable,
    FuseState.DISABLE,
  ],
  ['EnableNodeCliInspectArguments', FuseV1Options.EnableNodeCliInspectArguments, FuseState.DISABLE],
  [
    'EnableEmbeddedAsarIntegrityValidation',
    FuseV1Options.EnableEmbeddedAsarIntegrityValidation,
    FuseState.ENABLE,
  ],
  ['OnlyLoadAppFromAsar', FuseV1Options.OnlyLoadAppFromAsar, FuseState.ENABLE],
  [
    'LoadBrowserProcessSpecificV8Snapshot',
    FuseV1Options.LoadBrowserProcessSpecificV8Snapshot,
    FuseState.DISABLE,
  ],
  [
    'GrantFileProtocolExtraPrivileges',
    FuseV1Options.GrantFileProtocolExtraPrivileges,
    FuseState.DISABLE,
  ],
]

function stateName(state) {
  switch (state) {
    case FuseState.ENABLE:
      return 'enabled'
    case FuseState.DISABLE:
      return 'disabled'
    case FuseState.INHERIT:
      return 'inherit'
    case FuseState.REMOVED:
      return 'removed'
    default:
      return `unknown(${String(state)})`
  }
}

/**
 * Returns a list of human-readable mismatches between the observed fuse wire
 * and the expected hardened configuration.
 */
export function findFuseMismatches(wire) {
  const mismatches = []
  for (const [name, option, expected] of EXPECTED_FUSES) {
    if (wire[option] !== expected) {
      mismatches.push(`${name}: expected ${stateName(expected)}, found ${stateName(wire[option])}`)
    }
  }
  return mismatches
}

function resolveExecutable(target) {
  const resolved = resolve(target)
  if (!existsSync(resolved)) {
    throw new Error(`Path does not exist: ${resolved}`)
  }
  if (statSync(resolved).isFile()) return resolved
  const candidates = [
    join(resolved, 'win-unpacked', 'NexFetch.exe'),
    join(resolved, 'NexFetch.exe'),
  ]
  const found = candidates.find((candidate) => existsSync(candidate))
  if (!found) {
    throw new Error(
      `Could not find NexFetch.exe under ${resolved} (looked for win-unpacked/NexFetch.exe or NexFetch.exe).`,
    )
  }
  return found
}

async function main() {
  const target = process.argv.slice(2).find((argument) => !argument.startsWith('--'))
  if (!target) {
    console.error(
      'Usage: node scripts/verify-fuses.mjs <NexFetch.exe | release-dir | win-unpacked-dir>',
    )
    process.exit(1)
  }

  const executable = resolveExecutable(target)
  const wire = await getCurrentFuseWire(executable)
  console.log(`Electron fuses (${executable}):`)
  for (const [name, option, expected] of EXPECTED_FUSES) {
    const marker = wire[option] === expected ? 'ok' : 'MISMATCH'
    console.log(
      `  [${marker}] ${name}: ${stateName(wire[option])} (expected ${stateName(expected)})`,
    )
  }

  const mismatches = findFuseMismatches(wire)
  if (mismatches.length > 0) {
    console.error(`\nFuse verification failed:\n- ${mismatches.join('\n- ')}`)
    process.exit(1)
  }
  console.log('\nAll Electron fuses match the hardened configuration.')
}

const isEntryPoint =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))
if (isEntryPoint) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  })
}
