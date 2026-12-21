import { describe, expect, it } from 'vitest'
import { isAbsolute, join, relative, resolve } from 'node:path'
import { contentTypeForPath, resolveAppAssetPath } from '@main/app-assets'

describe('app:// asset resolution', () => {
  const root = resolve('/renderer-root')

  it('maps the index URL and asset URLs under the renderer root', () => {
    expect(resolveAppAssetPath(root, 'app://nexfetch/index.html')).toBe(join(root, 'index.html'))
    expect(resolveAppAssetPath(root, 'app://nexfetch/')).toBe(join(root, 'index.html'))
    expect(resolveAppAssetPath(root, 'app://nexfetch/assets/app.js')).toBe(
      join(root, 'assets', 'app.js'),
    )
  })

  it('rejects foreign schemes, hosts, and malformed URLs', () => {
    expect(resolveAppAssetPath(root, 'https://nexfetch/index.html')).toBeNull()
    expect(resolveAppAssetPath(root, 'file:///index.html')).toBeNull()
    expect(resolveAppAssetPath(root, 'app://elsewhere/index.html')).toBeNull()
    expect(resolveAppAssetPath(root, 'not a url')).toBeNull()
  })

  it('never allows traversal-shaped URLs to escape the renderer root', () => {
    for (const url of [
      'app://nexfetch/%2e%2e/main/index.js',
      'app://nexfetch/assets/%2e%2e/%2e%2e/secret.txt',
      'app://nexfetch/assets/../../secret.txt',
    ]) {
      const resolved = resolveAppAssetPath(root, url)
      if (resolved !== null) {
        const relativePath = relative(root, resolved)
        expect(relativePath.startsWith('..'), url).toBe(false)
        expect(isAbsolute(relativePath), url).toBe(false)
      }
    }
  })

  it('rejects encoded separators, null bytes, malformed escapes, and empty segments', () => {
    for (const url of [
      'app://nexfetch/assets%5c..%5csecret.txt',
      'app://nexfetch/assets/app%00.js',
      'app://nexfetch/assets//app.js',
      'app://nexfetch/%E0%A4%A',
    ]) {
      expect(resolveAppAssetPath(root, url), url).toBeNull()
    }
  })

  it('maps common asset extensions to content types', () => {
    expect(contentTypeForPath('index.html')).toBe('text/html; charset=utf-8')
    expect(contentTypeForPath('app.js')).toBe('text/javascript; charset=utf-8')
    expect(contentTypeForPath('styles.css')).toBe('text/css; charset=utf-8')
    expect(contentTypeForPath('icon.png')).toBe('image/png')
    expect(contentTypeForPath('font.woff2')).toBe('font/woff2')
    expect(contentTypeForPath('unknown.bin')).toBe('application/octet-stream')
  })
})
