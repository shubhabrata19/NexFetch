import { afterEach, describe, expect, it } from 'vitest'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { DomainError } from '@shared/domain/errors'
import {
  filterRedirectHeaders,
  requestFollowingRedirects,
  resolveRedirectTarget,
} from '@main/engines/http/http-client'

const servers: Array<{ close: () => Promise<void> }> = []

async function startServer(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<{ url: string }> {
  const server = createServer(handler)
  servers.push({
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()))
      }),
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Server did not bind a port')
  return { url: `http://127.0.0.1:${address.port}` }
}

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()?.close()
  }
})

describe('redirect policy', () => {
  it('rejects HTTPS to HTTP downgrade hops', () => {
    expect(() =>
      resolveRedirectTarget(new URL('https://example.test/file'), 'http://example.test/file'),
    ).toThrowError(DomainError)

    try {
      resolveRedirectTarget(new URL('https://example.test/file'), 'http://example.test/file')
    } catch (error) {
      expect(error).toMatchObject({ code: 'UNSUPPORTED_SOURCE' })
    }
  })

  it('allows HTTP to HTTPS upgrades and relative same-scheme redirects', () => {
    expect(
      resolveRedirectTarget(new URL('http://example.test/a'), 'https://example.test/b').href,
    ).toBe('https://example.test/b')
    expect(resolveRedirectTarget(new URL('https://example.test/a/b'), 'c').href).toBe(
      'https://example.test/a/c',
    )
  })

  it('keeps range headers on same-origin redirects and drops them cross-origin', () => {
    const from = new URL('https://example.test/file')
    const sameOrigin = new URL('https://example.test/other')
    const crossOrigin = new URL('https://cdn.example.test/file')

    expect(
      filterRedirectHeaders(
        { Range: 'bytes=5-', 'If-Range': 'etag', 'X-Test': '1' },
        from,
        sameOrigin,
      ),
    ).toEqual({ Range: 'bytes=5-', 'If-Range': 'etag', 'X-Test': '1' })
    expect(
      filterRedirectHeaders(
        { Range: 'bytes=5-', 'If-Range': 'etag', 'X-Test': '1' },
        from,
        crossOrigin,
      ),
    ).toEqual({ 'X-Test': '1' })
    expect(filterRedirectHeaders(undefined, from, crossOrigin)).toBeUndefined()
  })

  it('does not replay Range headers to a cross-origin redirect target', async () => {
    let targetRange: string | undefined
    const target = await startServer((request, response) => {
      targetRange = request.headers.range
      response.writeHead(200, { 'content-type': 'application/octet-stream' })
      response.end('ok')
    })
    const redirector = await startServer((_request, response) => {
      response.writeHead(302, { location: `${target.url}/file` })
      response.end()
    })

    const result = await requestFollowingRedirects({
      method: 'GET',
      url: `${redirector.url}/start`,
      signal: new AbortController().signal,
      headers: { Range: 'bytes=10-', 'If-Range': 'etag' },
    })
    expect(result.redirects).toBe(1)
    expect(targetRange).toBeUndefined()
    await result.response.body?.cancel()
    await result.release()
  })
})
