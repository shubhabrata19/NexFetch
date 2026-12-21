import { describe, expect, it } from 'vitest'
import { buildContentSecurityPolicy, buildMetaContentSecurityPolicy } from '@shared/security/csp'

function directive(policy: string, name: string): string | null {
  const entry = policy
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${name} `))
  return entry ?? null
}

describe('content security policy', () => {
  it('uses a strict production script policy in both header and meta form', () => {
    for (const policy of [buildContentSecurityPolicy(false), buildMetaContentSecurityPolicy()]) {
      expect(directive(policy, 'script-src')).toBe("script-src 'self'")
      expect(directive(policy, 'object-src')).toBe("object-src 'none'")
      expect(directive(policy, 'base-uri')).toBe("base-uri 'self'")
      expect(directive(policy, 'connect-src')).toBe("connect-src 'self'")
      expect(policy).not.toContain('unsafe-eval')
      expect(policy).not.toContain('http://localhost')
    }
  })

  it('keeps frame-ancestors in the header policy but omits it from meta delivery', () => {
    expect(buildContentSecurityPolicy(false)).toContain("frame-ancestors 'none'")
    expect(buildMetaContentSecurityPolicy()).not.toContain('frame-ancestors')
  })

  it('allows the Vite dev server transport only in development', () => {
    const dev = buildContentSecurityPolicy(true)
    expect(directive(dev, 'script-src')).toBe("script-src 'self' 'unsafe-inline' 'unsafe-eval'")
    expect(directive(dev, 'connect-src')).toBe(
      "connect-src 'self' http://localhost:* ws://localhost:*",
    )
  })
})
