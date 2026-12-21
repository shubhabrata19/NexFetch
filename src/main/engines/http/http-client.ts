import { fetch as undiciFetch, type Dispatcher } from 'undici'
import { DomainError } from '@shared/domain/errors'
import type { UrlNetworkGuard } from '@shared/domain/engine'
import { parseHttpUrl } from './http-url'

export interface HttpRequestOptions {
  method: 'HEAD' | 'GET'
  url: string
  signal: AbortSignal
  headers?: Record<string, string>
  timeoutMs?: number
  maxRedirects?: number
  /** Validates and pins every hop of the request before it is contacted. */
  networkGuard?: UrlNetworkGuard
}

export interface HttpRequestResult {
  response: Response
  finalUrl: URL
  redirects: number
  /** Releases the per-request connection pin after the body is finished. */
  release: () => Promise<void>
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308])
const REDIRECT_SCOPED_HEADERS = new Set(['range', 'if-range'])

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

function sameOrigin(first: URL, second: URL): boolean {
  return (
    first.protocol === second.protocol &&
    first.hostname === second.hostname &&
    first.port === second.port
  )
}

/**
 * Resolves a redirect target and refuses HTTPS-to-HTTP downgrade hops so
 * signed query strings and downloaded bytes cannot be forced over plaintext.
 */
export function resolveRedirectTarget(currentUrl: URL, location: string): URL {
  let next: URL
  try {
    next = parseHttpUrl(new URL(location, currentUrl).href)
  } catch (error) {
    if (error instanceof DomainError) throw error
    throw new DomainError('INVALID_URL', 'The link redirected to an invalid address.')
  }
  if (currentUrl.protocol === 'https:' && next.protocol === 'http:') {
    throw new DomainError(
      'UNSUPPORTED_SOURCE',
      'NexFetch refused to follow a redirect from HTTPS to an insecure HTTP address.',
    )
  }
  return next
}

/**
 * Conditional/range headers describe the original request only. They are
 * dropped when a redirect crosses origins so they are not replayed to a
 * different host.
 */
export function filterRedirectHeaders(
  headers: Record<string, string> | undefined,
  fromUrl: URL,
  toUrl: URL,
): Record<string, string> | undefined {
  if (!headers || sameOrigin(fromUrl, toUrl)) return headers
  const filtered: Record<string, string> = {}
  for (const [key, value] of Object.entries(headers)) {
    if (REDIRECT_SCOPED_HEADERS.has(key.toLowerCase())) continue
    filtered[key] = value
  }
  return filtered
}

/**
 * Performs an HTTP request with a bounded, explicitly validated redirect
 * chain. Query strings stay out of logs and error messages.
 */
export async function requestFollowingRedirects(
  options: HttpRequestOptions,
): Promise<HttpRequestResult> {
  if (options.signal.aborted) {
    throw new DomainError('CANCELLED', 'The request was cancelled.')
  }

  const timeoutSignal =
    options.timeoutMs && options.timeoutMs > 0 ? AbortSignal.timeout(options.timeoutMs) : null
  const signal = timeoutSignal ? AbortSignal.any([options.signal, timeoutSignal]) : options.signal
  const maxRedirects = options.maxRedirects ?? 5

  let currentUrl = parseHttpUrl(options.url)
  let requestHeaders = options.headers
  for (let redirects = 0; redirects <= maxRedirects; redirects += 1) {
    const pin = options.networkGuard ? await options.networkGuard.authorize(currentUrl) : null
    let released = false
    const release = async (): Promise<void> => {
      if (released) return
      released = true
      if (!pin) return
      try {
        await pin.release()
      } catch {
        // Releasing a connection pin must never mask the request outcome.
      }
    }

    let response: Response
    try {
      const init: Record<string, unknown> = {
        method: options.method,
        redirect: 'manual',
        signal,
        headers: {
          Accept: '*/*',
          'Accept-Encoding': 'identity',
          'User-Agent': 'NexFetch/1.0',
          ...requestHeaders,
        },
      }
      if (pin) init.dispatcher = pin.dispatcher as Dispatcher
      response = (await undiciFetch(
        currentUrl.href,
        init as unknown as Parameters<typeof undiciFetch>[1],
      )) as unknown as Response
    } catch (error) {
      await release()
      if (options.signal.aborted) {
        throw new DomainError('CANCELLED', 'The request was cancelled.')
      }
      if (isAbortError(error)) {
        throw new DomainError(
          'NETWORK_ERROR',
          'The server took too long to respond. Try again.',
          true,
        )
      }
      throw new DomainError(
        'NETWORK_ERROR',
        'The server could not be reached. Check the link and your connection.',
        true,
      )
    }

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers.get('location')
      if (!location) {
        return { response, finalUrl: currentUrl, redirects, release }
      }
      if (redirects >= maxRedirects) {
        await cancelBody(response)
        await release()
        throw new DomainError('NETWORK_ERROR', 'The link redirected too many times.')
      }

      await cancelBody(response)
      await release()
      const nextUrl = resolveRedirectTarget(currentUrl, location)
      requestHeaders = filterRedirectHeaders(requestHeaders, currentUrl, nextUrl)
      currentUrl = nextUrl
      continue
    }

    return { response, finalUrl: currentUrl, redirects, release }
  }

  throw new DomainError('NETWORK_ERROR', 'The link redirected too many times.')
}

export async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel()
  } catch {
    // A response that is already closed does not need cleanup.
  }
}

export function mapHttpStatus(status: number, retryAfter: string | null): DomainError {
  if (status === 401 || status === 403) {
    return new DomainError(
      'ACCESS_RESTRICTED',
      'The server refused access to this file. NexFetch does not bypass sign-ins or paywalls.',
    )
  }
  if (status === 404 || status === 410) {
    return new DomainError('NOT_FOUND', 'The file was not found at this address.')
  }
  if (status === 429) {
    const retryHint = retryAfter ? ` Try again in ${retryAfter} seconds.` : ''
    return new DomainError(
      'NETWORK_ERROR',
      `The server is rate limiting requests.${retryHint}`,
      true,
    )
  }
  if (status >= 500) {
    return new DomainError(
      'NETWORK_ERROR',
      'The server returned an error. Try again in a moment.',
      true,
    )
  }
  return new DomainError('NETWORK_ERROR', `The server returned HTTP ${status}.`, status >= 500)
}
