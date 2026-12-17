import dns from 'node:dns'
import http from 'node:http'
import type { IncomingMessage } from 'node:http'
import https from 'node:https'
import net from 'node:net'
import type { LookupFunction } from 'node:net'
import { addAbortSignal, pipeline } from 'node:stream'
import type { Readable, Transform } from 'node:stream'
import zlib from 'node:zlib'
import { parseWebUrl } from '../shared/webUrl.ts'

export const FETCH_TIMEOUT_MS = 15_000
export const MAX_PAGE_BYTES = 5 * 1024 * 1024
const MAX_REDIRECTS = 5
const HTML_TYPES = new Set(['text/html', 'application/xhtml+xml'])

export class WebFetchError extends Error {}

const BLOCKED = new net.BlockList()
for (const [prefix, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  BLOCKED.addSubnet(prefix, bits, 'ipv4')
}
for (const [prefix, bits] of [
  ['::', 96],
  ['64:ff9b::', 96],
  ['64:ff9b:1::', 48],
  ['100::', 64],
  ['2001:db8::', 32],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  BLOCKED.addSubnet(prefix, bits, 'ipv6')
}

/** False for loopback, private, link-local, Tailscale CGNAT, multicast, and other non-internet addresses. */
export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address)
  if (family === 0) { return false }
  return !BLOCKED.check(address, family === 4 ? 'ipv4' : 'ipv6')
}

const LOOPBACK = new net.BlockList()
LOOPBACK.addSubnet('127.0.0.0', 8, 'ipv4')
LOOPBACK.addAddress('::1', 'ipv6')

function isLoopbackAddress(address: string): boolean {
  const family = net.isIP(address)
  return family !== 0 && LOOPBACK.check(address, family === 4 ? 'ipv4' : 'ipv6')
}

// LG_ALLOW_LOCAL_FETCH=1 also allows loopback, so verification journeys can capture a page
// from a fixture server on 127.0.0.1. Never set it on an instance other people can reach.
function defaultAllowAddress(): (address: string) => boolean {
  return process.env.LG_ALLOW_LOCAL_FETCH === '1' ? (a) => isPublicAddress(a) || isLoopbackAddress(a) : isPublicAddress
}

export interface ResolvedAddress {
  address: string
  family: number
}

export interface FetchPageOptions {
  resolve?: (hostname: string) => Promise<Array<ResolvedAddress>>
  allowAddress?: (address: string) => boolean
  timeoutMs?: number
  maxBytes?: number
}

export interface FetchedPage {
  url: string
  html: string
}

const systemResolve = (hostname: string) => dns.promises.lookup(hostname, { all: true, verbatim: true })

function guardedLookup(resolve: NonNullable<FetchPageOptions['resolve']>, allow: (address: string) => boolean): LookupFunction {
  return (hostname, options, callback) => {
    resolve(hostname).then(
      (addresses) => {
        const blocked = addresses.find((a) => !allow(a.address))
        if (addresses.length === 0 || blocked) {
          callback(new WebFetchError(`${hostname} resolves to a private address`), '', 0)
          return
        }
        if (options.all) { callback(null, addresses) }
        else { callback(null, addresses[0].address, addresses[0].family) }
      },
      (error: unknown) => callback(error instanceof Error ? error : new Error(String(error)), '', 0),
    )
  }
}

function requestOnce(url: URL, lookup: LookupFunction, signal: AbortSignal): Promise<IncomingMessage> {
  const client = url.protocol === 'https:' ? https : http
  return new Promise((resolve, reject) => {
    const req = client.request(url, {
      method: 'GET',
      lookup,
      signal,
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; LearningGraph/0.1)',
        accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1',
        'accept-encoding': 'gzip, deflate, br',
        'accept-language': 'en',
      },
    })
    req.on('response', resolve)
    req.on('error', reject)
    req.end()
  })
}

function decompressor(encoding: string | undefined): Transform | null {
  switch (encoding?.trim().toLowerCase()) {
    case 'gzip':
    case 'x-gzip':
      return zlib.createGunzip()
    case 'deflate':
      return zlib.createInflate()
    case 'br':
      return zlib.createBrotliDecompress()
    default:
      return null
  }
}

// pipeline() destroys the decompressor when the response errors or closes early, and the abort
// signal destroys it on timeout. A plain pipe() would leave a stalled or reset body waiting forever.
function decoded(res: IncomingMessage, signal: AbortSignal): Readable {
  const unzip = decompressor(res.headers['content-encoding'])
  if (!unzip) { return addAbortSignal(signal, res) }
  pipeline(res, addAbortSignal(signal, unzip), () => {})
  return unzip
}

async function readText(res: IncomingMessage, maxBytes: number, signal: AbortSignal): Promise<string> {
  const declared = Number(res.headers['content-length'])
  if (declared > maxBytes) {
    res.destroy()
    throw new WebFetchError('The page is larger than 5 MB')
  }
  const chunks: Array<Buffer> = []
  let total = 0
  for await (const chunk of decoded(res, signal)) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))
    total += buf.length
    if (total > maxBytes) {
      res.destroy()
      throw new WebFetchError('The page is larger than 5 MB')
    }
    chunks.push(buf)
  }
  const charset = /charset="?([^";\s]+)/i.exec(res.headers['content-type'] ?? '')?.[1]
  let decoder: TextDecoder
  try {
    decoder = new TextDecoder(charset ?? 'utf8')
  } catch {
    decoder = new TextDecoder('utf-8')
  }
  return decoder.decode(Buffer.concat(chunks))
}

/**
 * Fetches one HTML page from the public internet. Every hop, redirects included, must
 * resolve only to public addresses, and the socket connects to the address that was checked.
 */
export async function fetchPage(rawUrl: string, options: FetchPageOptions = {}): Promise<FetchedPage> {
  const allow = options.allowAddress ?? defaultAllowAddress()
  const lookup = guardedLookup(options.resolve ?? systemResolve, allow)
  const maxBytes = options.maxBytes ?? MAX_PAGE_BYTES
  const signal = AbortSignal.timeout(options.timeoutMs ?? FETCH_TIMEOUT_MS)
  let current = rawUrl
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const url = parseWebUrl(current)
      const literal = url.hostname.replaceAll(/^\[|\]$/g, '')
      if (net.isIP(literal) !== 0 && !allow(literal)) {
        throw new WebFetchError(`${url.hostname} is a private address`)
      }
      const res = await requestOnce(url, lookup, signal)
      const status = res.statusCode ?? 0
      if (status >= 300 && status < 400 && res.headers.location) {
        res.resume()
        current = new URL(res.headers.location, url).toString()
        continue
      }
      if (status < 200 || status >= 300) {
        res.resume()
        throw new WebFetchError(`The page answered with HTTP ${status}`)
      }
      const type = (res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
      if (!HTML_TYPES.has(type)) {
        res.resume()
        throw new WebFetchError(`The address is not a web page (${type || 'no content type'})`)
      }
      return { url: url.toString(), html: await readText(res, maxBytes, signal) }
    }
    throw new WebFetchError('The page redirected more than 5 times')
  } catch (error) {
    if (signal.aborted) { throw new WebFetchError('The page took longer than 15 s to load') }
    throw error
  }
}
