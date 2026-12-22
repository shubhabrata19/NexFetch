function buildPolicy(isDev: boolean, includeFrameAncestors: boolean): string {
  const scriptSources = isDev ? "'self' 'unsafe-inline' 'unsafe-eval'" : "'self'"
  const connectSources = isDev ? "'self' http://localhost:* ws://localhost:*" : "'self'"
  const directives = [
    "default-src 'self'",
    `script-src ${scriptSources}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https://i.ytimg.com https://img.youtube.com https://yt3.ggpht.com https://yt3.googleusercontent.com",
    "font-src 'self' data:",
    `connect-src ${connectSources}`,
    "media-src 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ]
  if (includeFrameAncestors) directives.push("frame-ancestors 'none'")
  return directives.join('; ')
}

export function buildContentSecurityPolicy(isDev: boolean): string {
  return buildPolicy(isDev, true)
}

/**
 * CSP for a `<meta http-equiv>` tag. `frame-ancestors` is ignored in meta
 * delivery, so it is omitted here and enforced by the response header policy.
 */
export function buildMetaContentSecurityPolicy(): string {
  return buildPolicy(false, false)
}
