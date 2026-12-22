import { afterEach, describe, expect, it } from 'vitest'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createAppProtocolHandler } from '@main/app-protocol'

const directories: string[] = []

function createRendererRoot(): string {
  const root = mkdtempSync(join(tmpdir(), 'nexfetch-app-protocol-'))
  directories.push(root)
  mkdirSync(join(root, 'assets'), { recursive: true })
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>NexFetch</title>')
  writeFileSync(join(root, 'assets', 'app.js'), 'console.log("ok")')
  return root
}

function request(method: string, url: string): Request {
  return { method, url } as Request
}

afterEach(() => {
  while (directories.length > 0) {
    const directory = directories.pop()
    if (directory) rmSync(directory, { recursive: true, force: true })
  }
})

describe('app:// protocol handler', () => {
  it('serves renderer assets with CSP and content-type headers', async () => {
    const rendererRoot = createRendererRoot()
    const handler = createAppProtocolHandler({ rendererRoot, isDev: false })

    const response = await handler(request('GET', 'app://nexfetch/index.html'))
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(response.headers.get('x-content-type-options')).toBe('nosniff')
    expect(response.headers.get('content-security-policy')).toContain("script-src 'self'")
    expect(response.headers.get('content-security-policy')).not.toContain('unsafe-eval')
    expect(await response.text()).toContain('NexFetch')

    const script = await handler(request('GET', 'app://nexfetch/assets/app.js'))
    expect(script.status).toBe(200)
    expect(script.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(await script.text()).toBe('console.log("ok")')
  })

  it('answers HEAD without a body and rejects other methods', async () => {
    const rendererRoot = createRendererRoot()
    const handler = createAppProtocolHandler({ rendererRoot, isDev: false })

    const head = await handler(request('HEAD', 'app://nexfetch/index.html'))
    expect(head.status).toBe(200)
    expect(await head.text()).toBe('')

    const post = await handler(request('POST', 'app://nexfetch/index.html'))
    expect(post.status).toBe(405)
  })

  it('returns 404 for missing files, traversal attempts, and foreign origins', async () => {
    const rendererRoot = createRendererRoot()
    const handler = createAppProtocolHandler({ rendererRoot, isDev: false })

    for (const url of [
      'app://nexfetch/missing.html',
      'app://nexfetch/%2e%2e/secret.txt',
      'app://nexfetch/assets',
      'app://other/index.html',
    ]) {
      const response = await handler(request('GET', url))
      expect(response.status, url).toBe(404)
    }
  })
})
