import { readFile } from 'node:fs/promises'
import type { Protocol, Session } from 'electron'
import { buildContentSecurityPolicy } from '@shared/security/csp'
import { APP_SCHEME, contentTypeForPath, resolveAppAssetPath } from './app-assets'

type AppProtocolHandler = (request: Request) => Promise<Response> | Response

export function registerAppSchemePrivileges(
  electronProtocol: Pick<Protocol, 'registerSchemesAsPrivileged'>,
): void {
  electronProtocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        codeCache: true,
      },
    },
  ])
}

export function createAppProtocolHandler(options: {
  rendererRoot: string
  isDev: boolean
}): AppProtocolHandler {
  const csp = buildContentSecurityPolicy(options.isDev)
  return async (request: Request): Promise<Response> => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405 })
    }

    const filePath = resolveAppAssetPath(options.rendererRoot, request.url)
    if (!filePath) return new Response('Not Found', { status: 404 })

    try {
      const data = await readFile(filePath)
      const body = request.method === 'HEAD' ? null : new Uint8Array(data)
      return new Response(body, {
        status: 200,
        headers: {
          'Content-Type': contentTypeForPath(filePath),
          'Content-Security-Policy': csp,
          'X-Content-Type-Options': 'nosniff',
          'Cache-Control': 'no-cache',
        },
      })
    } catch {
      return new Response('Not Found', { status: 404 })
    }
  }
}

export function registerAppProtocol(options: {
  session: Session
  rendererRoot: string
  isDev: boolean
}): void {
  options.session.protocol.handle(
    APP_SCHEME,
    createAppProtocolHandler({ rendererRoot: options.rendererRoot, isDev: options.isDev }),
  )
}
