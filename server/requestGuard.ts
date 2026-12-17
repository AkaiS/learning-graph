import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { MiddlewareHandler } from 'hono'

export interface GuardRequest {
  method: string
  host: string | undefined
  origin: string | undefined
  secFetchSite: string | undefined
  authorization: string | undefined
}

export type GuardDecision =
  | { allow: true; via: 'bearer' | 'same-origin' | 'safe-read' }
  | { allow: false; reason: string }

export interface GuardOptions {
  token: string
  allowedHosts?: ReadonlyArray<string>
}

const LOCAL_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '[::1]'])

function hostnameOf(host: string): string | null {
  try {
    return new URL(`http://${host}`).hostname.toLowerCase()
  } catch {
    return null
  }
}

export function isAllowedHost(host: string | undefined, allowedHosts: ReadonlyArray<string> = []): boolean {
  const hostname = host ? hostnameOf(host) : null
  if (!hostname) { return false }
  return LOCAL_HOSTNAMES.has(hostname) || hostname.endsWith('.ts.net') || allowedHosts.includes(hostname)
}

const digest = (s: string) => createHash('sha256').update(s).digest()

function sameToken(given: string, token: string): boolean {
  return timingSafeEqual(digest(given), digest(token))
}

// Browsers send Sec-Fetch-Site and cannot forge it. Non-browser clients omit it.
function browserSameOrigin(secFetchSite: string | undefined): boolean {
  return secFetchSite === undefined || secFetchSite === 'same-origin' || secFetchSite === 'none'
}

/**
 * Lets a request reach the API only from Learning Graph's own pages, a safe read with no
 * cross-site browser context, or a caller holding the capture token. No route sends CORS headers.
 */
export function checkRequest(req: GuardRequest, options: GuardOptions): GuardDecision {
  if (!isAllowedHost(req.host, options.allowedHosts)) { return { allow: false, reason: 'unknown Host' } }
  if (req.authorization !== undefined) {
    const match = /^Bearer\s+(\S+)$/i.exec(req.authorization)
    return match && sameToken(match[1], options.token)
      ? { allow: true, via: 'bearer' }
      : { allow: false, reason: 'wrong capture token' }
  }
  if (req.origin !== undefined) {
    const originHost = URL.canParse(req.origin) ? new URL(req.origin).host.toLowerCase() : null
    return originHost === req.host?.toLowerCase() && browserSameOrigin(req.secFetchSite)
      ? { allow: true, via: 'same-origin' }
      : { allow: false, reason: 'cross-origin request' }
  }
  if ((req.method === 'GET' || req.method === 'HEAD') && browserSameOrigin(req.secFetchSite)) {
    return { allow: true, via: 'safe-read' }
  }
  return { allow: false, reason: 'write without Origin or capture token' }
}

export function allowedHostsFromEnv(): Array<string> {
  return (process.env.LG_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean)
}

export function requestGuard(options: GuardOptions): MiddlewareHandler {
  return async (c, next) => {
    const decision = checkRequest(
      {
        method: c.req.method,
        host: c.req.header('host'),
        origin: c.req.header('origin'),
        secFetchSite: c.req.header('sec-fetch-site'),
        authorization: c.req.header('authorization'),
      },
      options,
    )
    if (!decision.allow) { return c.json({ error: `Request blocked: ${decision.reason}` }, 403) }
    await next()
  }
}

/** The capture token: LG_CAPTURE_TOKEN, else `<dir>/capture-token`, created with mode 0600 on first use. */
export function loadCaptureToken(dir: string): string {
  const fromEnv = process.env.LG_CAPTURE_TOKEN?.trim()
  if (fromEnv) { return fromEnv }
  const file = path.join(dir, 'capture-token')
  try {
    fs.writeFileSync(file, `${randomBytes(32).toString('base64url')}\n`, { mode: 0o600, flag: 'wx' })
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) { throw error }
  }
  fs.chmodSync(file, 0o600)
  const token = fs.readFileSync(file, 'utf8').trim()
  if (!token) { throw new Error(`${file} is empty; delete it to create a new capture token`) }
  return token
}
