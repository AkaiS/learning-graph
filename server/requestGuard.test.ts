import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Hono } from 'hono'
import { checkRequest, loadCaptureToken, requestGuard } from './requestGuard.ts'
import type { GuardRequest } from './requestGuard.ts'

const token = 'secret-token'
const base: GuardRequest = { method: 'POST', host: '127.0.0.1:5173', origin: undefined, secFetchSite: undefined, authorization: undefined }

const cases: Array<[string, Partial<GuardRequest>, boolean]> = [
  ['same-origin POST from the Vite page', { origin: 'http://127.0.0.1:5173', secFetchSite: 'same-origin' }, true],
  ['same-origin POST over Tailscale', { host: 'box.tail1.ts.net', origin: 'https://box.tail1.ts.net', secFetchSite: 'same-origin' }, true],
  ['same-origin POST from localhost', { host: 'localhost:5173', origin: 'http://localhost:5173' }, true],
  ['cross-site text/plain POST', { origin: 'https://evil.example', secFetchSite: 'cross-site' }, false],
  ['Origin matching Host but Sec-Fetch-Site cross-site', { origin: 'http://127.0.0.1:5173', secFetchSite: 'cross-site' }, false],
  ['Origin from another port on the same machine', { origin: 'http://127.0.0.1:8080', secFetchSite: 'same-site' }, false],
  ['Origin null from a sandboxed frame', { origin: 'null' }, false],
  ['DNS rebinding Host', { host: 'evil.example:5173', origin: 'http://evil.example:5173', secFetchSite: 'same-origin' }, false],
  ['missing Host', { host: undefined, origin: 'http://127.0.0.1:5173' }, false],
  ['POST with no Origin and no token', {}, false],
  ['POST with the capture token', { authorization: `Bearer ${token}` }, true],
  ['POST with a wrong capture token', { authorization: 'Bearer nope' }, false],
  ['wrong token even from the same origin', { origin: 'http://127.0.0.1:5173', authorization: 'Bearer nope' }, false],
  ['GET with no browser context (curl)', { method: 'GET' }, true],
  ['same-origin GET', { method: 'GET', secFetchSite: 'same-origin' }, true],
  ['typed-in navigation GET', { method: 'GET', secFetchSite: 'none' }, true],
  ['cross-site GET (img or script tag)', { method: 'GET', secFetchSite: 'cross-site' }, false],
  ['GET to an unknown Host', { method: 'GET', host: '192.168.1.5:3001' }, false],
  ['allowed extra host', { method: 'GET', host: 'study.lan:3001' }, true],
  ['IPv6 loopback Host', { method: 'GET', host: '[::1]:3001' }, true],
]

for (const [name, overrides, allowed] of cases) {
  await test(`guard: ${name} → ${allowed ? 'allow' : 'block'}`, () => {
    const decision = checkRequest({ ...base, ...overrides }, { token, allowedHosts: ['study.lan'] })
    assert.equal(decision.allow, allowed, JSON.stringify(decision))
  })
}

const app = new Hono().basePath('/api')
app.use(requestGuard({ token }))
app.post('/notes', (c) => c.json({ ok: true }, 201))

await test('the middleware answers 403 with no CORS header for a cross-site write', async () => {
  const res = await app.request('http://127.0.0.1:3001/api/notes', {
    method: 'POST',
    headers: { host: '127.0.0.1:3001', origin: 'https://evil.example', 'sec-fetch-site': 'cross-site', 'content-type': 'text/plain' },
    body: '{}',
  })
  assert.equal(res.status, 403)
  assert.equal(res.headers.get('access-control-allow-origin'), null)
})

await test('the middleware lets a same-origin write and a token write through', async () => {
  const same = await app.request('http://127.0.0.1:3001/api/notes', {
    method: 'POST',
    headers: { host: '127.0.0.1:3001', origin: 'http://127.0.0.1:3001', 'sec-fetch-site': 'same-origin' },
  })
  assert.equal(same.status, 201)
  const bearer = await app.request('http://127.0.0.1:3001/api/notes', {
    method: 'POST',
    headers: { host: '127.0.0.1:3001', authorization: `Bearer ${token}` },
  })
  assert.equal(bearer.status, 201)
})

await test('loadCaptureToken creates one 0600 token file and reuses it', () => {
  const saved = process.env.LG_CAPTURE_TOKEN
  delete process.env.LG_CAPTURE_TOKEN
  try {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-token-'))
    const first = loadCaptureToken(dir)
    assert.match(first, /^[\w-]{40,}$/)
    assert.equal(fs.statSync(path.join(dir, 'capture-token')).mode & 0o777, 0o600)
    assert.equal(loadCaptureToken(dir), first)
    process.env.LG_CAPTURE_TOKEN = 'from-env'
    assert.equal(loadCaptureToken(dir), 'from-env')
  } finally {
    if (saved === undefined) { delete process.env.LG_CAPTURE_TOKEN }
    else { process.env.LG_CAPTURE_TOKEN = saved }
  }
})
