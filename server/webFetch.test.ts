import assert from 'node:assert/strict'
import http from 'node:http'
import test from 'node:test'
import zlib from 'node:zlib'
import { fetchPage, isPublicAddress, WebFetchError } from './webFetch.ts'

await test('isPublicAddress blocks loopback, private, link-local, CGNAT, and IPv6 local ranges', () => {
  const blocked = [
    '127.0.0.1', '127.8.8.8', '0.0.0.0', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '100.127.255.254', '224.0.0.1', '255.255.255.255', '::1', '::', 'fc00::1', 'fd12:3456::1', 'fe80::1',
    '::ffff:127.0.0.1', '::ffff:10.0.0.1', 'ff02::1', 'not-an-ip',
  ]
  const allowed = ['8.8.8.8', '1.1.1.1', '172.32.0.1', '100.128.0.1', '2606:4700:4700::1111', '2001:4860:4860::8888']
  for (const a of blocked) { assert.equal(isPublicAddress(a), false, a) }
  for (const a of allowed) { assert.equal(isPublicAddress(a), true, a) }
})

await test('isPublicAddress blocks IPv6 forms that embed an IPv4 address: NAT64, IPv4-compatible, and 6to4', () => {
  for (const a of ['64:ff9b::7f00:1', '64:ff9b::a9fe:a9fe', '64:ff9b::808:808', '::7f00:1', '::a00:1', '::808:808', '2002:7f00:1::1', '2002:a9fe:a9fe::', '2002::1']) {
    assert.equal(isPublicAddress(a), false, a)
  }
  for (const a of ['::ffff:8.8.8.8', '2001:4860:4860::8888', '2003::1']) { assert.equal(isPublicAddress(a), true, a) }
})

const server = http.createServer((req, res) => {
  const route = req.url ?? '/'
  const html = (body: string | Buffer, headers: http.OutgoingHttpHeaders = {}) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers })
    res.end(body)
  }
  if (route === '/page') { html('<html><body><p>hello page</p></body></html>') }
  else if (route === '/gzip') { html(zlib.gzipSync('<p>zipped page</p>'), { 'content-encoding': 'gzip' }) }
  else if (route === '/hop') { res.writeHead(302, { location: '/page' }).end() }
  else if (route === '/to-metadata') { res.writeHead(302, { location: 'http://169.254.169.254/latest/meta-data' }).end() }
  else if (route === '/to-internal') { res.writeHead(301, { location: `http://internal.test:${port()}/page` }).end() }
  else if (route === '/loop') { res.writeHead(302, { location: '/loop' }).end() }
  else if (route === '/pdf') { res.writeHead(200, { 'content-type': 'application/pdf' }).end('%PDF') }
  else if (route === '/big') { html('x'.repeat(4096)) }
  else if (route === '/missing') { res.writeHead(404, { 'content-type': 'text/html' }).end('nope') }
  else if (route === '/gzip-stall' || route === '/gzip-reset') {
    res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' })
    const zipped = zlib.gzipSync('<p>'.padEnd(4096, 'x'))
    res.write(zipped.subarray(0, 64))
    if (route === '/gzip-reset') { setTimeout(() => res.socket?.destroy(), 50) }
  }
  else if (route === '/slow') { setTimeout(() => html('<p>late</p>'), 2000) }
  else { res.writeHead(500).end() }
})
await new Promise<void>((resolve) => {
  server.listen(0, '127.0.0.1', resolve)
})
const port = () => {
  const address = server.address()
  if (address === null || typeof address === 'string') { throw new Error('test server is not listening on TCP') }
  return address.port
}

// The test server stands in for a public site: public.test resolves to it, and only its address is allowed.
const resolve = async (hostname: string) => {
  if (hostname === 'public.test') { return [{ address: '127.0.0.1', family: 4 }] }
  if (hostname === 'internal.test') { return [{ address: '10.0.0.7', family: 4 }] }
  if (hostname === 'mixed.test') { return [{ address: '127.0.0.1', family: 4 }, { address: '192.168.0.9', family: 4 }] }
  throw new Error(`no such host ${hostname}`)
}
const allowAddress = (a: string) => a === '127.0.0.1' || isPublicAddress(a)
const site = (route: string, host = 'public.test') => `http://${host}:${port()}${route}`
const options = { resolve, allowAddress }

await test('fetchPage refuses loopback addresses by default, by IP and by name', async () => {
  await assert.rejects(fetchPage(`http://127.0.0.1:${port()}/page`), WebFetchError)
  await assert.rejects(fetchPage(`http://[::1]:${port()}/page`), WebFetchError)
  await assert.rejects(fetchPage(`http://localhost:${port()}/page`), /private address/)
})

await test('fetchPage reads an allowed HTML page, following redirects and gzip', async () => {
  assert.deepEqual(await fetchPage(site('/page'), options), { url: site('/page'), html: '<html><body><p>hello page</p></body></html>' })
  assert.equal((await fetchPage(site('/hop'), options)).url, site('/page'))
  assert.equal((await fetchPage(site('/gzip'), options)).html, '<p>zipped page</p>')
})

await test('fetchPage checks every redirect hop again', async () => {
  await assert.rejects(fetchPage(site('/to-metadata'), options), /169\.254\.169\.254 is a private address/)
  await assert.rejects(fetchPage(site('/to-internal'), options), /internal\.test resolves to a private address/)
})

await test('fetchPage refuses a host if any of its addresses is private', async () => {
  await assert.rejects(fetchPage(site('/page', 'mixed.test'), options), /private address/)
})

await test('fetchPage refuses non-HTML, oversized, failing, looping, slow, and non-http pages', async () => {
  await assert.rejects(fetchPage(site('/pdf'), options), /not a web page/)
  await assert.rejects(fetchPage(site('/big'), { ...options, maxBytes: 1024 }), /larger than 5 MB/)
  await assert.rejects(fetchPage(site('/missing'), options), /HTTP 404/)
  await assert.rejects(fetchPage(site('/loop'), options), /more than 5 times/)
  await assert.rejects(fetchPage(site('/slow'), { ...options, timeoutMs: 200 }), /longer than 15 s/)
  await assert.rejects(fetchPage('ftp://public.test/file', options), /http/)
})

await test('fetchPage rejects a gzip body that stalls or resets midway, instead of hanging', { timeout: 5000 }, async () => {
  await assert.rejects(fetchPage(site('/gzip-stall'), { ...options, timeoutMs: 300 }), /longer than 15 s/)
  await assert.rejects(fetchPage(site('/gzip-reset'), options))
})

await test('LG_ALLOW_LOCAL_FETCH=1 opens loopback only, and nothing else private', async () => {
  process.env.LG_ALLOW_LOCAL_FETCH = '1'
  try {
    assert.equal((await fetchPage(`http://127.0.0.1:${port()}/page`)).html, '<html><body><p>hello page</p></body></html>')
    await assert.rejects(fetchPage(`http://127.0.0.1:${port()}/to-metadata`), /169\.254\.169\.254 is a private address/)
    await assert.rejects(fetchPage(site('/page', 'mixed.test'), { resolve }), /private address/)
  } finally {
    delete process.env.LG_ALLOW_LOCAL_FETCH
  }
  await assert.rejects(fetchPage(`http://127.0.0.1:${port()}/page`), WebFetchError)
})

server.closeAllConnections()
server.close()
