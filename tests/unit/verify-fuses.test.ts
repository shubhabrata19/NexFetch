import { describe, expect, it } from 'vitest'
// @ts-expect-error - verify-fuses.mjs is a plain ESM script without type declarations
import { EXPECTED_FUSES, findFuseMismatches } from '../../scripts/verify-fuses.mjs'

type ExpectedFuse = [name: string, option: number, expectedState: number]

function hardenedWire(): Record<number, number> {
  const wire: Record<number, number> = {}
  for (const [, option, expected] of EXPECTED_FUSES as ExpectedFuse[]) {
    wire[option] = expected
  }
  return wire
}

describe('Electron fuse verification', () => {
  it('accepts the hardened fuse wire', () => {
    expect(findFuseMismatches(hardenedWire())).toEqual([])
  })

  it('reports each mismatched fuse', () => {
    const wire = hardenedWire()
    const [, runAsNode] = (EXPECTED_FUSES as ExpectedFuse[])[0] as ExpectedFuse
    wire[runAsNode] = 49

    expect(findFuseMismatches(wire)).toEqual(['RunAsNode: expected disabled, found enabled'])
  })

  it('reports missing fuse values as mismatches', () => {
    expect(findFuseMismatches({}).length).toBe((EXPECTED_FUSES as ExpectedFuse[]).length)
  })
})
