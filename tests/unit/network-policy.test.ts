import { afterEach, describe, expect, it, vi } from 'vitest'
import { createServer } from 'node:http'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { EngineContext } from '@shared/domain/engine'
import { NetworkAccessGuard, isBlockedAddress } from '@main/security/network-policy'
import { requestFollowingRedirects } from '@main/engines/http/http-client'
import { previewHttp } from '@main/engines/http/http-preview'

const servers: Array<{ close: () => Promise<void> }> = []

async function startServer(
  handler: (request: IncomingMessage, response: ServerResponse) => void,
): Promise<number> {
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
  return address.port
}

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()?.close()
  }
})

describe('address classification', () => {
  it('blocks private, loopback, link-local, mapped, and transition addresses', () => {
    for (const address of [
      '127.0.0.1',
      '10.0.0.1',
      '172.16.5.4',
      '192.168.1.1',
      '169.254.169.254',
      '100.64.0.1',
      '0.0.0.0',
      '224.0.0.1',
      '::',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:169.254.169.254',
      '::ffff:10.0.0.1',
      '64:ff9b::7f00:1',
      '2002:7f00:1::1',
      '2001:0000:4136:e378:8000:63bf:3fff:fdd2',
      'not-an-address',
    ]) {
      expect(isBlockedAddress(address), address).toBe(true)
    }
  })

  it('allows public IPv4 and IPv6 addresses', () => {
    for (const address of [
      '8.8.8.8',
      '1.1.1.1',
      '93.184.216.34',
      '2606:4700:4700::1111',
      '::ffff:8.8.8.8',
    ]) {
      expect(isBlockedAddress(address), address).toBe(false)
    }
  })
})

describe('network access guard', () => {
  it('allows a public host without prompting', async () => {
    const authorizeLocal = vi.fn(async () => false)
    const guard = new NetworkAccessGuard({
      resolve: async () => [{ address: '93.184.216.34', family: 4 }],
      authorizeLocal,
    })

    const pin = await guard.authorize(new URL('https://example.com/file'))
    expect(authorizeLocal).not.toHaveBeenCalled()
    expect(pin.dispatcher).toBeDefined()
    await pin.release()
  })

  it('denies a private host when no local authorizer is configured', async () => {
    const guard = new NetworkAccessGuard({
      resolve: async () => [{ address: '127.0.0.1', family: 4 }],
    })

    await expect(guard.authorize(new URL('http://local.test:8080/file'))).rejects.toMatchObject({
      code: 'PERMISSION_DENIED',
    })
  })

  it('asks for approval for private and mixed-resolution hosts', async () => {
    const authorizeLocal = vi.fn(async () => true)
    const guard = new NetworkAccessGuard({
      resolve: async (hostname) =>
        hostname === 'mixed.test'
          ? [
              { address: '93.184.216.34', family: 4 },
              { address: '10.0.0.5', family: 4 },
            ]
          : [{ address: '192.168.1.20', family: 4 }],
      authorizeLocal,
    })

    const local = await guard.authorize(new URL('http://printer.test:631/jobs'))
    expect(authorizeLocal).toHaveBeenCalledWith('printer.test:631', [
      { address: '192.168.1.20', family: 4 },
    ])
    await local.release()

    const mixed = await guard.authorize(new URL('http://mixed.test/'))
    expect(authorizeLocal).toHaveBeenCalledTimes(2)
    await mixed.release()
  })

  it('blocks mapped loopback literals unless approved', async () => {
    const authorizeLocal = vi.fn(async () => false)
    const guard = new NetworkAccessGuard({ authorizeLocal })

    await expect(
      guard.authorize(new URL('http://[::ffff:127.0.0.1]:9000/')),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(authorizeLocal).toHaveBeenCalledTimes(1)
  })

  it('fails with a network error when DNS resolution fails', async () => {
    const guard = new NetworkAccessGuard({
      resolve: async () => {
        throw new Error('ENOTFOUND')
      },
    })

    await expect(guard.authorize(new URL('http://missing.invalid/'))).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    })
  })

  it('pins fetch connections and validates every redirect hop', async () => {
    const requested: string[] = []
    const port = await startServer((request, response) => {
      requested.push(request.url ?? '')
      if (request.url === '/redirect') {
        response.writeHead(302, { Location: `http://blocked.test:${port}/secret` })
        response.end()
        return
      }
      response.writeHead(200, { 'Content-Type': 'text/plain' })
      response.end('ok')
    })

    const approved = new Set(['pinned.test'])
    const guard = new NetworkAccessGuard({
      resolve: async () => [{ address: '127.0.0.1', family: 4 }],
      authorizeLocal: async (host) => approved.has(host.split(':')[0] ?? ''),
    })

    const direct = await requestFollowingRedirects({
      method: 'GET',
      url: `http://pinned.test:${port}/file`,
      signal: new AbortController().signal,
      networkGuard: guard,
    })
    expect(await direct.response.text()).toBe('ok')
    await direct.release()

    await expect(
      requestFollowingRedirects({
        method: 'GET',
        url: `http://pinned.test:${port}/redirect`,
        signal: new AbortController().signal,
        networkGuard: guard,
      }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(requested).toEqual(['/file', '/redirect'])
  })

  it('applies the guard to HTTP previews', async () => {
    let requests = 0
    const port = await startServer((_request, response) => {
      requests += 1
      response.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': '4',
        ETag: '"v1"',
      })
      response.end('data')
    })
    const context = (guard: NetworkAccessGuard): EngineContext => ({
      signal: new AbortController().signal,
      logger: { info: () => undefined, warn: () => undefined, error: () => undefined },
      dependencies: { resolve: () => null },
      networkGuard: guard,
    })

    const allowedGuard = new NetworkAccessGuard({
      resolve: async () => [{ address: '127.0.0.1', family: 4 }],
      authorizeLocal: async () => true,
    })
    const preview = await previewHttp(
      `http://pinned.test:${port}/file.bin`,
      context(allowedGuard),
    )
    expect(preview.title).toBe('file.bin')
    expect(requests).toBe(1)

    const blockedGuard = new NetworkAccessGuard({
      resolve: async () => [{ address: '127.0.0.1', family: 4 }],
    })
    await expect(
      previewHttp(`http://pinned.test:${port}/file.bin`, context(blockedGuard)),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' })
    expect(requests).toBe(1)
  })
})
